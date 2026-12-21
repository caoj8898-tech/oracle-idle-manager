-- 机器卡片手动排序（照 vps-panel-cf：长按拖动，松手自动保存）
ALTER TABLE machines ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
