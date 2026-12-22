"""Build independent 29-feature Sparkov Purchase and 22-feature PaySim Transfer datasets."""
import argparse
import gc
import json
import logging
import os
import tempfile

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from config import ARTIFACTS_DIR, DATA_INT_DIR, TEST_FILE, TRAIN_FILE, TRANSFER_FILE
from isolated_features import (
    PURCHASE_COLUMNS_29, TRANSFER_COLUMNS_22, PurchaseFeatureLedger,
    TransferFeatureLedger, haversine_km,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("build_isolated_datasets")
ANCHOR_TIMESTAMP = 1767225600.0
N_SYNTHETIC_WALLETS = 3_000
TRANSFER_COLUMNS_RAW = ["step", "nameOrig", "nameDest", "amount", "oldbalanceOrg", "isFraud"]
PURCHASE_COLUMNS_RAW = ["trans_date_trans_time", "cc_num", "merchant", "category", "amt", "lat", "long",
                        "city_pop", "dob", "merch_lat", "merch_long", "is_fraud"]


def _write_golden(frame: pd.DataFrame, cols: list[str], path) -> None:
    rows = frame[cols].head(250).to_dict(orient="records")
    with open(path, "w", encoding="utf-8") as stream:
        json.dump(rows, stream, indent=2)


def _write_purchase_batch(rows: list[dict], columns: list[str], state: dict) -> None:
    table = pa.Table.from_pandas(pd.DataFrame(rows, columns=columns), preserve_index=False)
    if state["writer"] is None:
        state["writer"] = pq.ParquetWriter(state["tmp_path"], table.schema, compression="snappy")
    state["writer"].write_table(table)
    state["row_count"] += len(rows)


def build_purchase_dataset(full_purchase: bool = False, sample_size: int | None = None,
                           write_golden: bool = True):
    """Read Sparkov only; optionally combine train/test while retaining source_split."""
    DATA_INT_DIR.mkdir(parents=True, exist_ok=True)
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    files = [(TRAIN_FILE, "train_csv")]
    if full_purchase:
        files.append((TEST_FILE, "test_csv"))
    ledger = PurchaseFeatureLedger()
    frames = []
    for path, split in files:
        raw = pd.read_csv(path, nrows=sample_size, usecols=PURCHASE_COLUMNS_RAW)
        raw["source_split"] = split
        raw["_dt"] = pd.to_datetime(raw["trans_date_trans_time"])
        frames.append(raw)
    df = pd.concat(frames, ignore_index=True)
    frames.clear()
    del raw
    gc.collect()
    df = df.sort_values(["_dt"], kind="stable").reset_index(drop=True)
    origin = df["_dt"].min()
    feature_cols = PURCHASE_COLUMNS_29 + ["is_fraud", "customer_id", "timestamp"]
    if full_purchase:
        feature_cols.append("source_split")
    out_path = DATA_INT_DIR / ("purchase_features_full_29.parquet" if full_purchase else "purchase_features_29.parquet")
    tmp_handle = tempfile.NamedTemporaryFile(prefix="purchase_features_", suffix=".tmp.parquet",
                                             dir=DATA_INT_DIR, delete=False)
    tmp_handle.close()
    writer_state = {"tmp_path": tmp_handle.name, "writer": None, "row_count": 0}
    rows: list[dict] = []
    golden_rows: list[dict] = []
    # Stable numeric ids remain purchase-domain local.
    customers = {value: f"PUR_{i:06d}" for i, value in enumerate(df["cc_num"].drop_duplicates())}
    for dt, cc_num, merchant, category, amt, lat, lon, city_pop, dob, merch_lat, merch_lon, fraud, split in df[
        ["_dt", "cc_num", "merchant", "category", "amt", "lat", "long", "city_pop", "dob",
         "merch_lat", "merch_long", "is_fraud", "source_split"]
    ].itertuples(index=False, name=None):
        t = ANCHOR_TIMESTAMP + (dt - origin).total_seconds()
        age = (dt - pd.to_datetime(dob)).total_seconds() / (365.25 * 86400)
        distance = float(haversine_km(lat, lon, merch_lat, merch_lon))
        customer = customers[cc_num]
        features = ledger.compute_purchase_row(customer, t, float(amt), str(category),
            str(merchant), age, distance, float(city_pop), dt.hour, dt.dayofweek)
        features.update(is_fraud=int(fraud), customer_id=customer, timestamp=t, source_split=split)
        rows.append(features)
        if write_golden and len(golden_rows) < 250:
            golden_rows.append({col: features[col] for col in PURCHASE_COLUMNS_29})
        if len(rows) >= 25_000:
            _write_purchase_batch(rows, feature_cols, writer_state)
            rows.clear()
    if rows:
        _write_purchase_batch(rows, feature_cols, writer_state)
    if writer_state["writer"] is None:
        raise ValueError("No Purchase rows were available to write.")
    writer_state["writer"].close()
    os.replace(writer_state["tmp_path"], out_path)
    del df
    gc.collect()
    if write_golden:
        with open(ARTIFACTS_DIR / "golden_rows_purchase.json", "w", encoding="utf-8") as stream:
            json.dump(golden_rows, stream, indent=2)
    logger.info("Wrote %d isolated Purchase rows to %s", writer_state["row_count"], out_path)
    return out_path


def build_transfer_dataset(full_transfer: bool = False, sample_size: int | None = None,
                           write_golden: bool = True):
    """Read PaySim only and map senders into deterministic buckets local to PaySim.

    The 3,000-wallet pool keeps average daily sender velocity near six transfers for
    the 31-day full dataset while retaining multi-day rolling history. Sender buckets
    use a stable PaySim-only hash and never depend on Sparkov.
    """
    DATA_INT_DIR.mkdir(parents=True, exist_ok=True)
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    df = pd.read_csv(
        TRANSFER_FILE,
        nrows=sample_size,
        usecols=TRANSFER_COLUMNS_RAW,
        dtype={
            "step": "int16",
            "nameOrig": "category",
            "nameDest": "category",
            "amount": "float64",
            "oldbalanceOrg": "float64",
            "isFraud": "int8",
        },
    )
    sender_values = df["nameOrig"].astype("string")
    sender_hashes = pd.util.hash_pandas_object(
        sender_values, index=False, hash_key="vigiliaPaySimKey"
    ).to_numpy(dtype=np.uint64)
    df["_sender_code"] = (sender_hashes % N_SYNTHETIC_WALLETS).astype(np.uint16)
    del sender_values, sender_hashes
    # Place transactions monotonically within each PaySim step. This preserves
    # source order for stable chronological splits while spreading equal-step rows
    # across the hour for realistic rolling-window velocities.
    step_groups = df.groupby("step", sort=False, observed=True)
    step_rank = step_groups.cumcount().to_numpy()
    step_size = step_groups["step"].transform("size").to_numpy()
    noise = (step_rank / step_size) * 3599.0
    df["_timestamp"] = ANCHOR_TIMESTAMP + (df["step"].to_numpy() - 1) * 3600.0 + noise
    df = df.sort_values(["_timestamp"], kind="stable").reset_index(drop=True)
    ledger = TransferFeatureLedger()
    feature_cols = TRANSFER_COLUMNS_22 + ["is_fraud", "customer_id", "timestamp"]
    out_path = DATA_INT_DIR / ("transfer_features_full_22.parquet" if full_transfer else "transfer_features_22.parquet")
    tmp_handle = tempfile.NamedTemporaryFile(prefix="transfer_features_", suffix=".tmp.parquet",
                                             dir=DATA_INT_DIR, delete=False)
    tmp_handle.close()
    writer_state = {"tmp_path": tmp_handle.name, "writer": None, "row_count": 0}
    rows: list[dict] = []
    golden_rows: list[dict] = []
    for t, sender_code, recipient, amount, balance, fraud in df[
        ["_timestamp", "_sender_code", "nameDest", "amount", "oldbalanceOrg", "isFraud"]
    ].itertuples(index=False, name=None):
        t = float(t)
        dow = int(((t // 86400) + 3) % 7)
        sender = f"CUST_{int(sender_code):06d}"
        features = ledger.compute_transfer_row(sender, str(recipient), t,
            float(amount), float(balance), int((t // 3600) % 24), dow)
        features.update(is_fraud=int(fraud), customer_id=sender, timestamp=t)
        rows.append(features)
        if write_golden and len(golden_rows) < 250:
            golden_rows.append({col: features[col] for col in TRANSFER_COLUMNS_22})
        if len(rows) >= 25_000:
            _write_purchase_batch(rows, feature_cols, writer_state)
            rows.clear()
    if rows:
        _write_purchase_batch(rows, feature_cols, writer_state)
    if writer_state["writer"] is None:
        raise ValueError("No Transfer rows were available to write.")
    writer_state["writer"].close()
    os.replace(writer_state["tmp_path"], out_path)
    del df
    gc.collect()
    if write_golden:
        with open(ARTIFACTS_DIR / "golden_rows_transfer.json", "w", encoding="utf-8") as stream:
            json.dump(golden_rows, stream, indent=2)
    logger.info("Wrote %d isolated Transfer rows to %s", writer_state["row_count"], out_path)
    return out_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--domain", choices=("purchase", "transfer", "all"), default="all")
    parser.add_argument("--full-purchase", action="store_true", help="Combine Sparkov train and test splits")
    parser.add_argument("--full-transfer", action="store_true", help="Build all PaySim transfer rows")
    parser.add_argument("--sample-size", type=int, default=None)
    args = parser.parse_args()
    purchase_sample_size = args.sample_size if args.sample_size is not None else (None if args.full_purchase else 150_000)
    transfer_sample_size = args.sample_size if args.sample_size is not None else (None if args.full_transfer else 150_000)
    if args.domain in ("purchase", "all"):
        build_purchase_dataset(args.full_purchase, purchase_sample_size)
    if args.domain in ("transfer", "all"):
        build_transfer_dataset(args.full_transfer, transfer_sample_size)


if __name__ == "__main__":
    main()
