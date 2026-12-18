# Submission Notes — TSK-DCF9295F

## Code / Workflow Script
Paste the entire contents of workflow.gs into the portal's Code / Workflow Script box.

## Demo / Reference Link
Paste your Google Sheet Viewer URL after creating and running the synthetic demo, or the repository URL after uploading this project. No live sheet/repository has been created by this package.

## Summary Notes (copy after confirming the tests)
Built a Google Apps Script pipeline for normalized B2B lead data, master and batch deduplication, explainable fit scoring, and clean/review routing. It handles missing values, invalid emails, free-mail noise, conflicting domains, and duplicate organization keys. ScriptLock, persisted daily run/fetch budgets, bounded retries and exponential backoff protect against collisions and quota exhaustion. The verification mapping separates private partner touchpoints from the public, PII-free certificate schema. Local tests passed: 18 synthetic rows, 9 clean, 9 review; 13 mocked/logic test cases passed, including 20 internal assertions. No external API or certificate issuance was performed.

After a successful Google Sheets run, append:
"Ran the offline demo in Google Sheets and verified the output counts, reason codes, and Run_Logs. Repeated runs did not append duplicate output rows."
