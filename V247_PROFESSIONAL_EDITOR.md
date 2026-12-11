# A2U v2.4.7 — Professional Workflow Editor (draft)
Base v2.4.6 ad84280e7d24ef2530de66d6420ee5417b99c507. Inherited release blocker: schema-7 lifecycle backup CI fails the sandbox credential permission guard. Do not deploy this branch until that is resolved and exact candidate validation passes.
## First increment
Existing grouping, multi-selection, duplicate, notes and tidy layout retained. Node search by name, type and ID, bounded to 30 local results; select and center without altering content. Dynamic minimap includes negative and distant coordinates, groups and notes; visible viewport outline, click navigation, arrow-key navigation, hide/show. Geometry and search unit tests registered in existing CI.
No dependencies, API, database schema, runner permission, or quota policy changes.
## Remaining
Editor history/undo-redo, copy/paste, Monaco and expression editing, version history and debugger improvements; browser interaction regression and usability review. Existing CI and VPS deployment blocker remain mandatory gates. Main and production VPS unchanged.
