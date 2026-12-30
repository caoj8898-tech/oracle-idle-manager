-- v1.0.17: agent reports its version on sync; old agents leave it empty,
-- panel shows 未上报（旧版） and 立即布置 gives the --upgrade-existing bootstrap line.
ALTER TABLE machines ADD COLUMN agent_version TEXT;
