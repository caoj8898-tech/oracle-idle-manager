-- v1.0.12：流量任务默认开启（此前默认关导致不走流量任务）；
-- 已有机器一并打开，之后可在详情页开关关闭，下次同步生效。
UPDATE machines SET traffic_enabled=1;
