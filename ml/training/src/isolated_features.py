"""Point-in-time feature calculators for independent Purchase and Transfer domains."""
from collections import defaultdict, deque
from typing import Any

import numpy as np

SENTINEL_TIME_S = 2_592_000.0
SENTINEL_DAYS = 30.0
EPSILON = 1e-6
EARTH_RADIUS_KM = 6371.0

PURCHASE_COLUMNS_29 = [
    "amount", "log_amount", "hour_of_day", "day_of_week", "is_weekend", "is_night",
    "customer_age", "distance_home_merchant_km", "city_pop_log", "merchant_category",
    "customer_avg_amount", "customer_std_amount", "customer_max_amount", "amount_to_avg_ratio",
    "amount_zscore_customer", "hour_share", "category_share", "merchant_visit_count",
    "avg_distance_home_km", "distance_zscore", "txn_count_1h", "txn_count_24h", "txn_count_7d",
    "amount_sum_24h", "time_since_last_txn_s", "is_new_merchant", "is_new_category",
    "history_length", "days_since_first_txn",
]
TRANSFER_COLUMNS_22 = [
    "amount", "log_amount", "hour_of_day", "day_of_week", "sender_avg_amount",
    "sender_std_amount", "sender_max_amount", "amount_to_avg_ratio", "sender_amount_zscore",
    "is_new_recipient", "pair_transfer_count", "recipient_share", "days_since_last_pair_transfer",
    "distinct_recipients_30d", "recipient_inbound_count_24h", "recipient_unique_senders_24h",
    "sender_txn_count_1h", "sender_txn_count_24h", "amount_to_balance_ratio", "history_length",
    "balance_drain_pct", "cold_start_drain_interaction",
]
TRANSFER_COLUMNS_20 = TRANSFER_COLUMNS_22[:20]


def haversine_km(lat1, lon1, lat2, lon2):
    lat1_r, lon1_r = np.radians(lat1), np.radians(lon1)
    lat2_r, lon2_r = np.radians(lat2), np.radians(lon2)
    dlat, dlon = lat2_r - lat1_r, lon2_r - lon1_r
    a = np.sin(dlat / 2) ** 2 + np.cos(lat1_r) * np.cos(lat2_r) * np.sin(dlon / 2) ** 2
    return EARTH_RADIUS_KM * 2 * np.arctan2(np.sqrt(a), np.sqrt(np.maximum(0.0, 1.0 - a)))


class PurchaseFeatureLedger:
    """Purchase-only history. Rows are calculated before the event is added to state."""
    def __init__(self):
        self.history = defaultdict(list)
        self.windows = defaultdict(lambda: {3600: deque(), 86400: deque(), 7 * 86400: deque()})
        self.amount_stats = defaultdict(lambda: [0, 0.0, 0.0, 0.0])  # n, sum, sumsq, max
        self.distance_stats = defaultdict(lambda: [0, 0.0, 0.0])
        self.hours = defaultdict(lambda: defaultdict(int))
        self.categories = defaultdict(lambda: defaultdict(int))
        self.merchants = defaultdict(lambda: defaultdict(int))

    def compute_purchase_row(self, cust_id, t, amt, cat, merch, age, dist_km, city_pop, dt_hour, dt_dow):
        h = self.history[cust_id]
        stats = self.amount_stats[cust_id]
        n, total, squares, maximum = stats
        avg = total / n if n else 0.0
        std = max(0.0, squares / n - avg * avg) ** 0.5 if n else 0.0
        d_n, d_sum, d_squares = self.distance_stats[cust_id]
        d_avg = d_sum / d_n if d_n else 0.0
        d_std = max(0.0, d_squares / d_n - d_avg * d_avg) ** 0.5 if d_n else 0.0
        w = self.windows[cust_id]
        for span, q in w.items():
            while q and q[0][0] < t - span:
                q.popleft()
        q1, q24, q7 = w[3600], w[86400], w[7 * 86400]
        row = dict(zip(PURCHASE_COLUMNS_29, [
            float(amt), float(np.log1p(amt)), int(dt_hour), int(dt_dow), int(dt_dow in (5, 6)),
            int(dt_hour <= 5), float(age), float(dist_km), float(np.log1p(city_pop)), str(cat),
            avg, std, maximum if n else 0.0, float(amt / max(avg, 1.0)),
            float((amt - avg) / std) if std else 0.0,
            self.hours[cust_id][dt_hour] / n if n else 0.0,
            self.categories[cust_id][cat] / n if n else 0.0,
            self.merchants[cust_id][merch], d_avg,
            float((dist_km - d_avg) / d_std) if d_std else 0.0,
            len(q1), len(q24), len(q7), sum(x[1] for x in q24),
            float(t - h[-1][0]) if h else SENTINEL_TIME_S,
            int(self.merchants[cust_id][merch] == 0), int(self.categories[cust_id][cat] == 0),
            len(h), float((t - h[0][0]) / 86400) if h else 0.0,
        ]))
        event = (float(t), float(amt), str(cat), str(merch), float(dist_km), int(dt_hour))
        h.append(event)
        for q in w.values():
            q.append(event)
        stats[0] += 1; stats[1] += amt; stats[2] += amt * amt; stats[3] = max(stats[3], amt)
        self.distance_stats[cust_id][0] += 1
        self.distance_stats[cust_id][1] += dist_km
        self.distance_stats[cust_id][2] += dist_km * dist_km
        self.hours[cust_id][dt_hour] += 1
        self.categories[cust_id][cat] += 1
        self.merchants[cust_id][merch] += 1
        return row


class TransferFeatureLedger:
    """PaySim-only transfer history with bounded rolling windows and indexed relationships."""
    def __init__(self):
        self.out = defaultdict(list)
        self.sender_windows = defaultdict(lambda: {3600: deque(), 86400: deque(), 30 * 86400: deque()})
        self.inbound = defaultdict(deque)
        self.pair_counts = defaultdict(int)
        self.pair_last_time = {}
        self.recipient_sender_windows = defaultdict(deque)
        self.recipient_sender_counts = defaultdict(dict)
        self.amount_stats = defaultdict(lambda: [0, 0.0, 0.0, 0.0])
        self.recipients_30d = defaultdict(dict)

    def compute_transfer_row(self, sender_id, recipient_id, t, amt, oldbalance, dt_hour, dt_dow):
        hist = self.out[sender_id]
        stats = self.amount_stats[sender_id]
        n, total, squares, maximum = stats
        avg = total / n if n else 0.0
        std = max(0.0, squares / n - avg * avg) ** 0.5 if n else 0.0
        windows = self.sender_windows[sender_id]
        for span, q in windows.items():
            while q and q[0][0] < t - span:
                old = q.popleft()
                if span == 30 * 86400:
                    cnt = self.recipients_30d[sender_id]
                    cnt[old[2]] -= 1
                    if cnt[old[2]] <= 0: del cnt[old[2]]
        q1, q24, q30 = windows[3600], windows[86400], windows[30 * 86400]
        inbound = self.inbound[recipient_id]
        while inbound and inbound[0][0] < t - 86400:
            inbound.popleft()
        recq = self.recipient_sender_windows[recipient_id]
        recipient_senders = self.recipient_sender_counts[recipient_id]
        while recq and recq[0][0] < t - 86400:
            expired = recq.popleft()
            expired_sender = expired[1]
            recipient_senders[expired_sender] -= 1
            if recipient_senders[expired_sender] == 0:
                del recipient_senders[expired_sender]
        pair_n = self.pair_counts[(sender_id, recipient_id)]
        drain = float(np.clip(amt / oldbalance, 0.0, 1.0)) if oldbalance > 0 else 0.0
        row = dict(zip(TRANSFER_COLUMNS_22, [
            float(amt), float(np.log1p(amt)), int(dt_hour), int(dt_dow), avg, std,
            maximum if n else 0.0, float(amt / max(avg, 1.0)),
            float((amt - avg) / std) if std else 0.0, int(pair_n == 0), pair_n,
            float(pair_n / n) if n else 0.0,
            float((t - self.pair_last_time[(sender_id, recipient_id)]) / 86400)
            if pair_n else SENTINEL_DAYS,
            len(self.recipients_30d[sender_id]), len(inbound), len(recipient_senders),
            len(q1), len(q24), float(amt / max(oldbalance, 1.0)), len(hist), drain,
            float(drain * int(pair_n == 0) / (1 + len(hist))),
        ]))
        event = (float(t), str(sender_id), str(recipient_id), float(amt))
        hist.append(event)
        for q in windows.values(): q.append(event)
        self.recipients_30d[sender_id][recipient_id] = self.recipients_30d[sender_id].get(recipient_id, 0) + 1
        self.inbound[recipient_id].append(event)
        self.recipient_sender_windows[recipient_id].append(event)
        recipient_senders[sender_id] = recipient_senders.get(sender_id, 0) + 1
        self.pair_counts[(sender_id, recipient_id)] += 1
        self.pair_last_time[(sender_id, recipient_id)] = float(t)
        stats[0] += 1; stats[1] += amt; stats[2] += amt * amt; stats[3] = max(stats[3], amt)
        return row
