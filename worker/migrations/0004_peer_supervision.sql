-- Existing requests were always initiated by the supervising user.
ALTER TABLE supervisor_requests ADD COLUMN requester_id INTEGER;

UPDATE supervisor_requests SET requester_id = supervisor_id;

-- Old approvals cannot complete a request under the new rules.
UPDATE supervisor_requests
SET status = 'expired', updated_at = CURRENT_TIMESTAMP
WHERE status = 'pending';

UPDATE users SET role = 'learner' WHERE role = 'supervisor';

CREATE UNIQUE INDEX idx_supervisor_requests_pending_pair
  ON supervisor_requests(supervisor_id, learner_id, kind) WHERE status = 'pending';

CREATE INDEX idx_supervisor_links_learner ON supervisor_links(learner_id);
