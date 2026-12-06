#!/usr/bin/env python3
"""Recompute missing review-case explanations with the currently loaded ML model.

Historical prediction fields are intentionally left untouched. The feature inputs
and explanation model metadata are saved alongside each generated SHAP payload.
Requires the local Docker Compose stack and ML Serving at localhost:8000.
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from statistics import mean, pstdev


def run_psql(sql: str, *, input_text: str | None = None) -> str:
    command = [
        "docker", "compose", "exec", "-T", "postgres", "psql",
        "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
        "-U", "vigilia", "-d", "vigilia", "-c", sql,
    ]
    result = subprocess.run(command, input=input_text, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return result.stdout.strip()


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def epoch_seconds(value: str | datetime) -> int:
    timestamp = parse_time(value) if isinstance(value, str) else value
    return int(timestamp.timestamp())


def avg_std_max(values: list[float]) -> tuple[float, float, float]:
    if not values:
        return 0.0, 0.0, 0.0
    return mean(values), pstdev(values), max(values)


def purchase_features(case: dict, activities: list[dict]) -> dict:
    when = parse_time(case["evaluated_at"])
    ts = int(when.timestamp())
    customer_id = case["customer_id"]
    amount = float(case["amount"])
    category = case.get("merchant_category") or "unknown"
    merchant_id = case.get("merchant_id")
    history = sorted(
        (row for row in activities
         if row["customer_id"] == customer_id
         and row["transaction_id"] != case["transaction_id"]
         and row["transaction_type"] == "PURCHASE"
         and parse_time(row["occurred_at"]) < when),
        key=lambda row: parse_time(row["occurred_at"]),
    )
    amounts = [float(row["amount"]) for row in history]
    avg_amount, std_amount, max_amount = avg_std_max(amounts)
    amount_to_avg = amount / max(avg_amount, 1.0) if history else amount
    amount_zscore = (amount - avg_amount) / std_amount if std_amount > 0 else 0.0
    hour = when.hour
    dow = when.weekday()
    n = len(history)
    hour_share = sum(parse_time(row["occurred_at"]).hour == hour for row in history) / n if n else 0.0
    category_share = sum(row.get("category") == category for row in history) / n if n else 0.0
    merchant_visits = sum(row.get("counterparty_id") == merchant_id for row in history) if merchant_id else 0
    ages = [epoch_seconds(row["occurred_at"]) for row in history]
    last_delta = ts - ages[-1] if ages else 2_592_000
    first_delta = (ts - ages[0]) / 86_400.0 if ages else 0.0
    recent = [row for row in history if ts - 7 * 86_400 <= epoch_seconds(row["occurred_at"]) < ts]
    day_recent = [row for row in history if ts - 86_400 <= epoch_seconds(row["occurred_at"]) < ts]
    hour_recent = [row for row in history if ts - 3_600 <= epoch_seconds(row["occurred_at"]) < ts]

    # The current transaction request path does not attach customer demographics
    # or home coordinates; its canonical feature calculator uses the same defaults.
    return {
        "amount": amount,
        "log_amount": math.log1p(amount),
        "hour_of_day": hour,
        "day_of_week": dow,
        "is_weekend": int(dow in (5, 6)),
        "is_night": int(hour <= 5),
        "customer_age": 0.0,
        "distance_home_merchant_km": 0.0,
        "city_pop_log": 0.0,
        "merchant_category": category,
        "customer_avg_amount": avg_amount,
        "customer_std_amount": std_amount,
        "customer_max_amount": max_amount,
        "amount_to_avg_ratio": amount_to_avg,
        "amount_zscore_customer": amount_zscore,
        "hour_share": hour_share,
        "category_share": category_share,
        "merchant_visit_count": merchant_visits,
        "avg_distance_home_km": 0.0,
        "distance_zscore": 0.0,
        "txn_count_1h": len(hour_recent),
        "txn_count_24h": len(day_recent),
        "txn_count_7d": len(recent),
        "amount_sum_24h": sum(float(row["amount"]) for row in day_recent),
        "time_since_last_txn_s": float(last_delta),
        "is_new_merchant": int(merchant_visits == 0),
        "is_new_category": int(not any(row.get("category") == category for row in history)),
        "history_length": n,
        "days_since_first_txn": first_delta,
    }


def transfer_features(case: dict, activities: list[dict]) -> dict:
    when = parse_time(case["evaluated_at"])
    ts = int(when.timestamp())
    sender_id = case["customer_id"]
    recipient_id = case.get("recipient_id")
    amount = float(case["amount"])
    history = sorted(
        (row for row in activities
         if row["customer_id"] == sender_id
         and row["transaction_id"] != case["transaction_id"]
         and row["transaction_type"] == "TRANSFER"
         and parse_time(row["occurred_at"]) < when),
        key=lambda row: parse_time(row["occurred_at"]),
    )
    amounts = [float(row["amount"]) for row in history]
    avg_amount, std_amount, max_amount = avg_std_max(amounts)
    pair = [row for row in history if recipient_id and row.get("counterparty_id") == recipient_id]
    is_new = int(not pair)
    pair_count = len(pair)
    pair_share = pair_count / len(history) if history else 0.0
    days_since_pair = (ts - epoch_seconds(pair[-1]["occurred_at"])) / 86_400.0 if pair else 30.0
    distinct_30d = len({row["counterparty_id"] for row in history
                        if row.get("counterparty_id")
                        and ts - 30 * 86_400 <= epoch_seconds(row["occurred_at"]) < ts})
    window_1h = [row for row in history if ts - 3_600 <= epoch_seconds(row["occurred_at"]) < ts]
    window_24h = [row for row in history if ts - 86_400 <= epoch_seconds(row["occurred_at"]) < ts]
    inbound = [row for row in activities
               if recipient_id and row.get("counterparty_id") == recipient_id
               and row["transaction_id"] != case["transaction_id"]
               and row["transaction_type"] == "TRANSFER"
               and ts - 86_400 <= epoch_seconds(row["occurred_at"]) < ts]
    sender_balance = float(case.get("sender_balance_before") or 0.0)
    balance_ratio = amount / max(sender_balance, 1.0)
    drain_pct = min(1.0, max(0.0, amount / sender_balance)) if sender_balance > 0.0 else 0.0

    return {
        "amount": amount,
        "log_amount": math.log1p(amount),
        "hour_of_day": when.hour,
        "day_of_week": when.weekday(),
        "sender_avg_amount": avg_amount,
        "sender_std_amount": std_amount,
        "sender_max_amount": max_amount,
        "amount_to_avg_ratio": amount / max(avg_amount, 1.0) if history else amount,
        "sender_amount_zscore": (amount - avg_amount) / std_amount if std_amount > 0 else 0.0,
        "is_new_recipient": is_new,
        "pair_transfer_count": pair_count,
        "recipient_share": pair_share,
        "days_since_last_pair_transfer": days_since_pair,
        "distinct_recipients_30d": distinct_30d,
        "recipient_inbound_count_24h": len(inbound),
        "recipient_unique_senders_24h": len({row["customer_id"] for row in inbound}),
        "sender_txn_count_1h": len(window_1h),
        "sender_txn_count_24h": len(window_24h),
        "amount_to_balance_ratio": balance_ratio,
        "history_length": len(history),
        "balance_drain_pct": drain_pct,
        "cold_start_drain_interaction": drain_pct * is_new / (1 + len(history)),
    }


def sql_string(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def main() -> int:
    cases_sql = """
        SELECT COALESCE(json_agg(to_jsonb(c)), '[]'::json)::text
        FROM (
          SELECT re.id::text AS evaluation_id, re.transaction_id::text AS transaction_id,
                 re.customer_id::text AS customer_id, re.transaction_type,
                 re.created_at AS evaluated_at, t.amount::text AS amount,
                 p.merchant_category, p.merchant_id::text AS merchant_id,
                 tr.recipient_customer_id::text AS recipient_id,
                 tr.sender_balance_before::text AS sender_balance_before
          FROM risk.review_cases rc
          JOIN risk.risk_evaluations re ON re.id = rc.risk_evaluation_id
          JOIN transaction.transactions t ON t.id = re.transaction_id
          LEFT JOIN transaction.payments p ON p.transaction_id = t.id
          LEFT JOIN transaction.transfers tr ON tr.transaction_id = t.id
          WHERE re.shap_values IS NULL
          ORDER BY re.created_at, re.id
        ) c;
    """
    activities_sql = """
        SELECT COALESCE(json_agg(to_jsonb(a)), '[]'::json)::text
        FROM (
          SELECT transaction_id::text AS transaction_id, customer_id::text AS customer_id,
                 transaction_type, amount::text AS amount,
                 counterparty_id, category, lat::text AS lat, lon::text AS lon, occurred_at
          FROM risk.customer_activity
        ) a;
    """
    cases = json.loads(run_psql(cases_sql))
    activities = json.loads(run_psql(activities_sql))
    if not cases:
        print("No review cases are missing SHAP values.")
        return 0

    generated = []
    for index, case in enumerate(cases, start=1):
        tx_type = case["transaction_type"].upper()
        spec = "purchase-v2" if tx_type == "PURCHASE" else "transfer-v2" if tx_type == "TRANSFER" else None
        if spec is None:
            raise RuntimeError(f"Unsupported transaction type {tx_type} for evaluation {case['evaluation_id']}")
        features = purchase_features(case, activities) if tx_type == "PURCHASE" else transfer_features(case, activities)
        body = json.dumps({
            "request_id": case["transaction_id"],
            "feature_spec_version": spec,
            "features": features,
        }).encode()
        endpoint = f"http://localhost:8000/explain/{tx_type.lower()}"
        request = urllib.request.Request(endpoint, body, {"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                explanation = json.load(response)
        except (urllib.error.HTTPError, urllib.error.URLError) as exc:
            detail = exc.read().decode(errors="replace") if isinstance(exc, urllib.error.HTTPError) else str(exc)
            raise RuntimeError(f"SHAP failed for transaction {case['transaction_id']}: {detail}") from exc
        contributions = explanation.get("contributions") or []
        if not contributions or not all(isinstance(item.get("shap"), (int, float)) for item in contributions):
            raise RuntimeError(f"ML Serving returned invalid SHAP data for {case['transaction_id']}")
        generated.append({
            "evaluation_id": case["evaluation_id"],
            "features": features,
            "shap_values": contributions,
            "model_name": explanation.get("model_name"),
            "model_version": explanation.get("model_version"),
            "feature_spec_version": spec,
        })
        print(f"Computed {index}/{len(cases)}: {case['transaction_id']} ({spec})")

    updates = ["BEGIN;"]
    for item in generated:
        features_json = sql_string(json.dumps(item["features"], separators=(",", ":")))
        shap_json = sql_string(json.dumps(item["shap_values"], separators=(",", ":")))
        model_name = sql_string(item["model_name"] or "")
        model_version = sql_string(item["model_version"] or "")
        spec = sql_string(item["feature_spec_version"])
        updates.append(
            "UPDATE risk.risk_evaluations SET "
            f"features={features_json}::jsonb, shap_values={shap_json}::jsonb, "
            f"explanation_model_name={model_name}, explanation_model_version={model_version}, "
            f"explanation_feature_spec_version={spec} "
            f"WHERE id={sql_string(item['evaluation_id'])}::uuid AND shap_values IS NULL;"
        )
    updates.append("COMMIT;")
    update_sql = "\n".join(updates)
    command = [
        "docker", "compose", "exec", "-T", "postgres", "psql",
        "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", "vigilia", "-d", "vigilia",
    ]
    result = subprocess.run(command, input=update_sql, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    print(f"Backfilled {len(generated)} review-case explanations using ML Serving model v3.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(f"Backfill failed: {error}", file=sys.stderr)
        sys.exit(1)
