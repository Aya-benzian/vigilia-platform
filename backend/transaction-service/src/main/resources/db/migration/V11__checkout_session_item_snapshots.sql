CREATE TABLE transaction.checkout_session_items (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id  UUID NOT NULL REFERENCES transaction.checkout_sessions(id) ON DELETE CASCADE,
    position    INTEGER NOT NULL CHECK (position >= 0),
    product_id  VARCHAR(100),
    name        VARCHAR(200) NOT NULL,
    quantity    INTEGER NOT NULL CHECK (quantity > 0),
    unit_amount NUMERIC(18,2) NOT NULL CHECK (unit_amount >= 0),
    image_url   VARCHAR(2048),
    CONSTRAINT uq_checkout_session_item_position UNIQUE (session_id, position)
);

CREATE INDEX idx_checkout_session_items_session
    ON transaction.checkout_session_items(session_id, position);
