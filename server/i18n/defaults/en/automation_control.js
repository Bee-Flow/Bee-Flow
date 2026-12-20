// @typecheck strict
module.exports = {
    "automation_control.cap": "Maximum parallel runs",
    "automation_control.unbounded": "No per-automation limit",
    "automation_control.cap_hint": "New live runs wait in order. When 100 are waiting, new requests are refused and queued events can retry. Paused runs release their place and wait again on resume.",
    "automation_control.queued": "Waiting for a free run slot",
    "automation_control.queue_delay": "In queue for {time}",
    "automation_control.waited": "Queued for {time}",
    "automation_control.live_note": "Saved settings apply to new live runs immediately. Changes to steps still need to be published.",
    "automation_control.checking": "Checking which runs would be deleted…",
    "automation_control.retention_failed": "Could not check the impact. Your retention setting is unchanged. Try again.",
    "automation_control.retention_impact": "The next cleanup permanently deletes completed runs older than {days} days. Currently affected runs: {runs}.",
    "automation_control.retention_data": "Golden runs: {goldens}. Form scenarios: {scenarios}. Saved test inputs: {fixtures}.",
    "automation_control.retention_apply": "Apply retention period",
    "automation_control.cancel": "Cancel",
};
