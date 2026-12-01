export const styles = `
.cmemory {
  --cm-bg: var(--dsw-alias-bg-base, #ffffff);
  --cm-surface: var(--dsw-alias-bg-layer-1, #f5f7fb);
  --cm-ink: var(--dsw-alias-label-primary, #25334a);
  --cm-muted: var(--dsw-alias-label-tertiary, #6b778c);
  --cm-line: var(--dsw-alias-border-l3, #e3e8f0);
  --cm-accent: color-mix(in srgb, #657eea 75%, var(--cm-ink));
  --cm-soft: color-mix(in srgb, var(--cm-accent) 7%, var(--cm-bg));
  --cm-green: color-mix(in srgb, #3c9c79 80%, var(--cm-ink));
  --cm-amber: color-mix(in srgb, #ae8138 75%, var(--cm-ink));
  color: var(--cm-ink); background: var(--cm-bg);
  font-family: 'SF Pro Text', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px; line-height: 1.65; width: 100%; height: 100%; overflow: auto;
  padding: max(28px, var(--dsh-frame-top-clearance, 0px)) clamp(20px, 4%, 64px) 56px;
  box-sizing: border-box; scrollbar-gutter: stable; container-type: inline-size;
  -webkit-font-smoothing: antialiased;
}
.cmemory *, .cmemory *::before, .cmemory *::after { box-sizing: border-box; }
.cmemory h1, .cmemory h2, .cmemory h3, .cmemory p { margin: 0; }
.cmemory h1 { font-size: 25px; font-weight: 650; letter-spacing: -.7px; line-height: 1.35; }
.cmemory h2 { font-size: 19px; font-weight: 620; letter-spacing: -.35px; line-height: 1.5; }
.cmemory h3 { font-size: 14px; font-weight: 600; margin: 0 0 14px; }
.cmemory-header { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 8px 0 27px; }
.cmemory-brand { display: flex; align-items: center; gap: 15px; }
.cmemory-brand-icon { display: grid; place-items: center; width: 48px; height: 48px; border: 1px solid color-mix(in srgb, var(--cm-accent) 20%, var(--cm-line)); border-radius: 15px; color: var(--cm-accent); background: var(--cm-soft); flex-shrink: 0; }
.cmemory-header p { color: var(--cm-muted); margin-top: 5px; font-size: 12px; }
.cmemory button, .cmemory input, .cmemory select, .cmemory textarea {
  color: var(--cm-ink); font: inherit; border: 1px solid var(--cm-line); border-radius: 8px; background: var(--cm-bg);
}
.cmemory button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 35px; padding: 6px 13px; cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s, color .15s; }
.cmemory button:hover:not(:disabled) { background: var(--cm-surface); border-color: color-mix(in srgb, var(--cm-ink) 22%, var(--cm-line)); }
.cmemory button:active:not(:disabled) { background: var(--cm-soft); }
.cmemory button:disabled { cursor: default; opacity: .44; }
.cmemory button.cmemory-primary { color: #fff; border-color: #5268d5; background: #5268d5; font-weight: 550; box-shadow: 0 2px 4px #263d8e15; }
.cmemory button.cmemory-primary:hover:not(:disabled) { background: #4257bf; border-color: #4257bf; }
.cmemory button.cmemory-icon-button { width: 35px; padding: 0; color: var(--cm-muted); }
.cmemory :focus-visible { outline: 2px solid var(--cm-accent); outline-offset: 3px; }
.cmemory input, .cmemory select, .cmemory textarea { padding: 9px 12px; min-height: 38px; max-width: 100%; }
.cmemory input:hover, .cmemory select:hover, .cmemory textarea:hover { border-color: color-mix(in srgb, var(--cm-ink) 22%, var(--cm-line)); }
.cmemory select { color-scheme: light dark; cursor: pointer; }
.cmemory option { color: var(--cm-ink); background: var(--cm-bg); }
.cmemory textarea { resize: vertical; line-height: 1.8; }
.cmemory input::placeholder, .cmemory textarea::placeholder { color: var(--cm-muted); opacity: .8; }
.cmemory svg { flex-shrink: 0; }
.cmemory-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cmemory-projectbar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; padding: 13px 17px; border: 1px solid var(--cm-line); border-radius: 10px; background: color-mix(in srgb, var(--cm-surface) 60%, var(--cm-bg)); }
.cmemory-projectbar label { display: flex; align-items: center; gap: 9px; color: var(--cm-muted); font-size: 12px; min-width: 0; max-width: 100%; }
.cmemory-projectbar select { min-width: 125px; max-width: min(260px, 100%); text-overflow: ellipsis; min-height: 30px; padding: 3px 24px 3px 8px; color: var(--cm-ink); font-size: 13px; font-weight: 550; border-color: transparent; background: transparent; }
.cmemory-directory { color: var(--cm-muted); font-size: 11px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; max-width: 42%; padding-left: 18px; border-left: 1px solid var(--cm-line); }
.cmemory-count { display: inline-flex; align-items: center; gap: 7px; color: var(--cm-muted); font-size: 11px; margin-left: auto; }
.cmemory-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--cm-muted); flex-shrink: 0; }
.cmemory-dot-green { background: var(--cm-green); box-shadow: 0 0 0 3px color-mix(in srgb, var(--cm-green) 10%, transparent); }
.cmemory-dot-amber { background: var(--cm-amber); }
.cmemory-tabs { display: flex; gap: 21px; border-bottom: 1px solid var(--cm-line); overflow-x: auto; margin-top: 10px; scrollbar-width: thin; }
.cmemory-tabs button { flex-shrink: 0; border: 0; border-radius: 0; color: var(--cm-muted); padding: 17px 1px 15px; position: relative; font-size: 12px; background: transparent; }
.cmemory-tabs button:hover:not(:disabled) { background: transparent; color: var(--cm-ink); }
.cmemory-tabs button[aria-current] { color: var(--cm-accent); font-weight: 600; }
.cmemory-tabs button[aria-current]::after { content: ''; position: absolute; height: 3px; background: var(--cm-accent); bottom: 0; left: 0; right: 0; border-radius: 3px 3px 0 0; }
.cmemory-tab-count { font-size: 10px; line-height: 18px; padding: 0 5px; background: var(--cm-soft); border-radius: 5px; font-variant-numeric: tabular-nums; }
.cmemory-overview { display: grid; grid-template-columns: minmax(230px, 1.3fr) minmax(180px, .8fr) minmax(185px, .85fr); gap: 26px; align-items: center; padding: 27px 25px; margin: 27px 0 29px; background: var(--cm-soft); border: 1px solid color-mix(in srgb, var(--cm-accent) 16%, var(--cm-line)); border-radius: 13px; }
.cmemory-overview-intro { display: flex; gap: 14px; align-items: center; }
.cmemory-overview-symbol { color: var(--cm-accent); }
.cmemory-overview h2 { font-size: 16px; letter-spacing: -.3px; }
.cmemory-overview p { color: var(--cm-muted); font-size: 11px; margin-top: 5px; }
.cmemory .cmemory-overview-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin: 0; padding-left: 24px; border-left: 1px solid color-mix(in srgb, var(--cm-accent) 14%, var(--cm-line)); }
.cmemory-overview-stats dt { font-size: 11px; }
.cmemory-overview-stats dd { font-size: 29px; font-weight: 620; letter-spacing: -.8px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.cmemory-overview-queue { display: grid; gap: 5px; }
.cmemory .cmemory-overview-queue button { width: 100%; display: grid; grid-template-columns: 1fr auto auto; justify-content: stretch; gap: 12px; padding: 7px 10px; min-height: 31px; border-color: transparent; background: transparent; font-size: 11px; color: var(--cm-muted); }
.cmemory-overview-queue button span { display: flex; align-items: center; gap: 8px; }
.cmemory-overview-queue strong { color: var(--cm-ink); font-size: 13px; font-variant-numeric: tabular-nums; }
.cmemory-library-heading { display: flex; justify-content: space-between; gap: 20px; align-items: center; margin-bottom: 16px; }
.cmemory-library-heading > div { display: flex; align-items: baseline; gap: 13px; }
.cmemory-library-heading h2 { font-size: 16px; }
.cmemory-library-heading span { font-size: 11px; color: var(--cm-muted); }
.cmemory-toolbar { display: flex; gap: 10px; align-items: center; margin: 0 0 8px; flex-wrap: wrap; }
.cmemory-search { display: flex; align-items: center; flex: 1; min-width: 180px; gap: 9px; padding-left: 12px; border: 1px solid var(--cm-line); border-radius: 8px; color: var(--cm-muted); background: var(--cm-bg); }
.cmemory .cmemory-search input { border: 0; width: 100%; min-width: 0; padding-left: 0; background: transparent; }
.cmemory-search:focus-within { outline: 2px solid var(--cm-accent); outline-offset: 2px; }
.cmemory .cmemory-search input:focus-visible { outline: none; }
.cmemory-toolbar select, .cmemory-toolbar > button { font-size: 12px; min-height: 38px; }
.cmemory-library { min-height: 280px; }
.cmemory-with-detail { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(280px, .8fr); gap: 24px; }
.cmemory-row { padding: 22px 4px; border-bottom: 1px solid var(--cm-line); }
.cmemory-memory-row { position: relative; padding: 23px 17px 21px 42px; border-radius: 8px; }
.cmemory-memory-row::before { content: ''; position: absolute; left: 15px; top: 29px; width: 9px; height: 9px; border: 2px solid var(--cm-accent); border-radius: 3px; opacity: .7; }
.cmemory-memory-row[data-kind=decision]::before { transform: rotate(45deg); border-color: #8d69bb; }
.cmemory-memory-row[data-kind=todo]::before { border-color: #ae843e; }
.cmemory-memory-row[data-kind=preference]::before { border-radius: 50%; border-color: #b86d86; }
.cmemory-memory-row[data-kind=note]::before { border-color: var(--cm-muted); }
.cmemory-memory-row:hover { background: color-mix(in srgb, var(--cm-surface) 65%, transparent); }
.cmemory-row.is-selected { background: var(--cm-soft); }
.cmemory-row-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; color: var(--cm-muted); font-size: 11px; }
.cmemory-row-meta time { margin-left: auto; font-size: 10px; font-variant-numeric: tabular-nums; }
.cmemory-kind { color: var(--cm-ink); font-size: 12px; font-weight: 600; }
.cmemory-candidate, .cmemory-confirmed { display: inline-block; border-radius: 5px; padding: 1px 7px; font-size: 10px; font-weight: 500; }
.cmemory-candidate { color: var(--cm-amber); background: color-mix(in srgb, #b68a3b 11%, transparent); }
.cmemory-confirmed { color: var(--cm-green); background: color-mix(in srgb, #398b6f 10%, transparent); }
.cmemory-row p { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 12px; max-width: 76ch; font-size: 13px; line-height: 1.95; }
.cmemory-row small { display: block; margin-top: 9px; color: var(--cm-muted); font-size: 11px; overflow-wrap: anywhere; }
.cmemory-row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 17px; margin-top: 14px; }
.cmemory-row-actions button { min-height: 25px; padding: 2px 0; font-size: 11px; border: 0; color: var(--cm-muted); border-radius: 3px; background: transparent; }
.cmemory-row-actions button:hover:not(:disabled) { color: var(--cm-accent); background: transparent; }
.cmemory-row-actions .cmemory-confirm-action { color: var(--cm-accent); }
.cmemory-list-note { color: var(--cm-muted); font-size: 11px; margin-top: 18px !important; padding-left: 4px; }
.cmemory-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; min-height: 290px; padding: 45px 24px; width: 100%; }
.cmemory-empty h2 { font-size: 18px; }
.cmemory-empty-icon { display: grid; place-items: center; font-size: 38px; width: 66px; height: 66px; border-radius: 20px; line-height: 1; background: var(--cm-soft); color: var(--cm-accent); margin-bottom: 20px; }
.cmemory-empty p { margin-top: 10px; color: var(--cm-muted); max-width: 50ch; }
.cmemory-empty button { margin-top: 21px; }
.cmemory-detail { border: 1px solid var(--cm-line); border-radius: 12px; padding: 0 20px 22px; min-width: 0; align-self: start; background: color-mix(in srgb, var(--cm-surface) 45%, var(--cm-bg)); margin-top: 12px; }
.cmemory-detail-heading { display: flex; align-items: center; justify-content: space-between; padding: 17px 0; }
.cmemory-detail-heading h2 { font-size: 14px; }
.cmemory-detail-heading button { font-size: 11px; min-height: 27px; }
.cmemory-source { margin-top: 20px; padding-top: 17px; border-top: 1px solid var(--cm-line); }
.cmemory pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 12px; line-height: 1.9; margin: 13px 0; max-height: 460px; overflow: auto; }
.cmemory dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 16px; font-size: 12px; }
.cmemory dt { color: var(--cm-muted); }
.cmemory dd { margin: 0; overflow-wrap: anywhere; }
.cmemory-muted { color: var(--cm-muted); font-size: 12px; }
.cmemory-alert, .cmemory-notice { padding: 12px 15px; border: 1px solid var(--cm-line); border-radius: 8px; margin: 14px 0 18px; overflow-wrap: anywhere; font-size: 12px; }
.cmemory-alert { border-color: color-mix(in srgb, #c5796b 45%, var(--cm-line)); background: color-mix(in srgb, #c5796b 8%, var(--cm-bg)); }
.cmemory-alert button { margin-left: 16px; min-height: 26px; padding: 0 9px; }
.cmemory-notice { background: color-mix(in srgb, #53a584 8%, var(--cm-bg)); }
.cmemory-dreams, .cmemory-connection { padding: 30px 0; max-width: 1120px; }
.cmemory-dream-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 28px; margin-bottom: 22px; }
.cmemory-dream-heading > div { min-width: 0; }
.cmemory-dream-heading p { margin-top: 9px; max-width: 68ch; color: var(--cm-muted); font-size: 12px; line-height: 1.85; }
.cmemory-dream-heading > button { margin-top: 3px; flex-shrink: 0; }
.cmemory-pending { margin: 22px 0 27px !important; font-size: 12px; padding: 16px 19px; background: var(--cm-soft); border: 1px solid var(--cm-line); border-radius: 9px; }
.cmemory-dream-run { position: relative; padding: 0 0 24px 24px; margin: 22px 0 0 5px; border-left: 1px solid var(--cm-line); }
.cmemory-dream-run::before { content: ''; position: absolute; width: 7px; height: 7px; top: 7px; left: -4px; border-radius: 50%; background: var(--cm-accent); box-shadow: 0 0 0 4px var(--cm-bg); }
.cmemory-dream-run p { margin: 10px 0; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 78ch; line-height: 1.9; }
.cmemory-dream-run > button { font-size: 11px; min-height: 29px; }
.cmemory-dream-flow { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 0; margin: 25px 0; list-style: none; border: 1px solid var(--cm-line); border-radius: 12px; overflow: hidden; }
.cmemory-dream-flow li { display: flex; gap: 13px; align-items: center; padding: 23px 20px; border-right: 1px solid var(--cm-line); background: color-mix(in srgb, var(--cm-surface) 45%, var(--cm-bg)); }
.cmemory-dream-flow li:last-child { border-right: 0; }
.cmemory-flow-icon { color: var(--cm-accent); display: flex; }
.cmemory-dream-flow strong { font-size: 12px; font-weight: 550; }
.cmemory-dream-flow small { display: block; font-size: 10px; color: var(--cm-muted); margin-top: 4px; }
.cmemory-flow-value { margin-left: auto; font-size: 25px; font-weight: 600; font-variant-numeric: tabular-nums; }
.cmemory-flow-value small { display: inline; font-size: 10px; font-weight: 400; margin-left: 5px; }
.cmemory-finding-label { display: inline-block; background: var(--cm-soft); color: var(--cm-accent); border-radius: 5px; padding: 2px 8px; font-size: 11px; }
.cmemory-finding[data-kind=risk] .cmemory-finding-label, .cmemory-finding[data-kind=question] .cmemory-finding-label { background: color-mix(in srgb, var(--cm-amber) 9%, transparent); color: var(--cm-amber); }
.cmemory-finding[data-kind=conflict] .cmemory-finding-label { color: #c57770; background: #c5777012; }
.cmemory-followup-status { display: flex; gap: 9px; align-items: center; color: var(--cm-muted); font-size: 11px; padding: 12px 15px; background: var(--cm-surface); border-radius: 8px; margin-bottom: 23px !important; }
.cmemory-task-filters { display: inline-flex; flex-wrap: wrap; gap: 3px; padding: 4px; background: var(--cm-surface); border: 1px solid var(--cm-line); border-radius: 9px; margin-bottom: 12px; }
.cmemory-task-filters button { color: var(--cm-muted); min-height: 30px; border-color: transparent; background: transparent; font-size: 12px; }
.cmemory-task-filters button[aria-pressed=true] { color: var(--cm-accent); background: var(--cm-bg); border-color: var(--cm-line); box-shadow: 0 1px 3px #15284d09; }
.cmemory-task-card { border: 1px solid var(--cm-line); border-radius: 11px; padding: 20px 22px; margin-top: 13px; }
.cmemory-task-state { display: inline-flex; align-items: center; gap: 7px; color: var(--cm-accent); }
.cmemory-task-state::before { content: ''; width: 6px; height: 6px; border: 1.5px solid currentColor; border-radius: 50%; }
.cmemory-task-card[data-state=needs_details] .cmemory-task-state, .cmemory-task-card[data-state=completion_reported] .cmemory-task-state { color: var(--cm-amber); }
.cmemory-task-card[data-state=done] .cmemory-task-state { color: var(--cm-green); }
.cmemory-task-card[data-state=blocked] .cmemory-task-state { color: #bd6d62; }
.cmemory-task-actions { margin-top: 18px; }
.cmemory-task-actions button { min-height: 30px; font-size: 11px; padding: 4px 11px; }
.cmemory .cmemory-complete-action { color: var(--cm-green); border-color: color-mix(in srgb, var(--cm-green) 30%, var(--cm-line)); background: color-mix(in srgb, var(--cm-green) 6%, var(--cm-bg)); }
.cmemory-task-card details { margin-top: 17px; padding-top: 13px; border-top: 1px solid var(--cm-line); }
.cmemory-task-card summary { font-size: 11px; color: var(--cm-muted); cursor: pointer; }
.cmemory-task-card details label { display: grid; gap: 7px; margin: 14px 0 10px; font-size: 12px; }
.cmemory-task-card details button { margin: 4px 7px 4px 0; font-size: 11px; }
.cmemory blockquote { margin: 12px 0; padding: 12px 17px; background: var(--cm-soft); border-left: 2px solid var(--cm-accent); border-radius: 0 7px 7px 0; }
.cmemory-knowledge { display: grid; gap: 15px; }
.cmemory-knowledge > p { max-width: 76ch; color: var(--cm-muted); font-size: 12px; }
.cmemory-knowledge > form { display: grid; grid-template-columns: minmax(200px, 1fr) auto; gap: 16px; align-items: end; padding: 22px; border-radius: 12px; background: var(--cm-soft); border: 1px solid var(--cm-line); margin: 4px 0 12px; }
.cmemory-knowledge > form > label:first-child { grid-column: 1 / -1; }
.cmemory-knowledge label { display: grid; gap: 7px; font-size: 12px; color: var(--cm-muted); }
.cmemory-knowledge label input, .cmemory-knowledge label select { width: 100%; color: var(--cm-ink); }
.cmemory-knowledge > article { border: 1px solid var(--cm-line); border-left: 3px solid var(--cm-accent); border-radius: 10px; padding: 21px; display: grid; gap: 15px; }
.cmemory-knowledge > article p { white-space: pre-wrap; max-width: 76ch; }
.cmemory-knowledge > article small { color: var(--cm-muted); overflow-wrap: anywhere; }
.cmemory-knowledge > details { border: 1px solid var(--cm-line); border-radius: 9px; padding: 15px 18px; }
.cmemory-knowledge summary { cursor: pointer; font-weight: 550; }
.cmemory-knowledge details[open] > summary { margin-bottom: 16px; }
.cmemory-knowledge > details > form { display: flex; flex-wrap: wrap; gap: 12px; }
.cmemory-knowledge > details > form input { flex: 1; min-width: 160px; }
.cmemory-knowledge > details > input, .cmemory-knowledge > details > select { width: 100%; margin: 8px 0 14px; }
.cmemory-knowledge > details label { margin: 14px 0; }
.cmemory-knowledge > h2:not(:first-child) { margin-top: 22px; font-size: 17px; }
.cmemory-knowledge > button { justify-self: start; }
.cmemory-connection > p { margin: 12px 0; max-width: 74ch; font-size: 12px; line-height: 1.9; }
.cmemory-connection > label { display: flex; flex-direction: column; gap: 8px; margin: 24px 0; max-width: 650px; color: var(--cm-muted); font-size: 12px; }
.cmemory-connection > h3 { margin-top: 30px; }
.cmemory-connection dl { margin: 24px 0; max-width: 550px; gap: 11px 30px; }
.cmemory-connection > details { padding: 18px 0; border-top: 1px solid var(--cm-line); }
.cmemory-connection summary { cursor: pointer; font-weight: 550; }
.cmemory-connection details[open] > summary { margin-bottom: 18px; }
.cmemory-setup { margin: 22px 0; padding: 24px; border: 1px solid var(--cm-line); border-radius: 12px; background: color-mix(in srgb, var(--cm-surface) 65%, var(--cm-bg)); }
.cmemory-setup p + p { margin-top: 12px; }
.cmemory form.cmemory-setup { display: grid; gap: 17px; max-width: 760px; }
.cmemory form.cmemory-setup label { display: flex; flex-direction: column; gap: 7px; font-size: 12px; color: var(--cm-muted); }
.cmemory form.cmemory-setup textarea { min-height: 110px; }
.cmemory form.cmemory-setup button { justify-self: start; }
.cmemory code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; overflow-wrap: anywhere; background: var(--cm-surface); padding: 2px 5px; border-radius: 4px; }
.cmemory-sync { padding: 16px 0; border-bottom: 1px solid var(--cm-line); }
.cmemory-sync strong { font-size: 12px; overflow-wrap: anywhere; }
.cmemory-sync p { font-size: 12px; color: var(--cm-muted); margin-top: 5px; }
.cmemory-workspace { display: grid; grid-template-columns: minmax(0,1fr) minmax(240px,285px); gap: 24px; align-items: start; }
.cmemory-page { min-width: 0; grid-column: 1; grid-row: 1; container-type: inline-size; }
.cmemory-rail { grid-column: 2; grid-row: 1; position: sticky; top: 12px; display: grid; gap: 14px; margin-top: 27px; max-height: calc(100% - 24px); min-width: 0; }
.cmemory-rail-card { border: 1px solid var(--cm-line); background: var(--cm-surface); border-radius: 10px; padding: 17px; min-width: 0; }
.cmemory-rail-card h2 { font-size: 15px; margin-bottom: 13px; }
.cmemory-rail-card dl { grid-template-columns: auto minmax(0,1fr); gap: 10px; align-items: baseline; }
.cmemory-rail-card dd { text-align: right; font-variant-numeric: tabular-nums; }
.cmemory-rail-card p { font-size: 11px; }
.cmemory-rail .cmemory-handoff textarea { max-height: 24vh; }
@container (max-width: 850px) {
  .cmemory-workspace { display: flex; flex-direction: column; gap: 0; }
  .cmemory-rail { position: static; width: 100%; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); }
  .cmemory-page { width: 100%; }
}
.cmemory-handoff label { display: grid; gap: 8px; font-size: 12px; color: var(--cm-muted); margin-bottom: 12px; }
.cmemory-handoff input { width: min(600px, 100%); }
.cmemory-handoff textarea { display: block; width: 100%; margin: 16px 0 12px; font-size: 12px; }
.cmemory-modal { background: var(--cm-bg); color: var(--cm-ink); width: min(560px, 100%); max-height: calc(100dvh - 60px); overflow: auto; border: 1px solid var(--cm-line); border-radius: 16px; padding: 30px; box-shadow: 0 24px 80px #0003; }
.cmemory-modal::backdrop { background: #111c3290; backdrop-filter: blur(4px); }
.cmemory-modal h2 { margin-bottom: 24px; }
.cmemory-modal form { display: flex; flex-direction: column; gap: 18px; }
.cmemory-modal label { display: flex; flex-direction: column; gap: 7px; font-size: 12px; }
.cmemory-modal small { font-size: 11px; color: var(--cm-muted); }
.cmemory-modal .cmemory-actions { margin-top: 8px; justify-content: flex-end; }
.cmemory-insights { max-width: 1200px; }
.cmemory-statistics { --cm-sent: #5a7cdb; --cm-mentioned: #51a78d; --cm-reply: #b184b4; --cm-other: #94a3b8; margin-bottom: 36px; padding-bottom: 30px; border-bottom: 1px solid var(--cm-line); }
.cm-stat-heading, .cm-stat-panel-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; }
.cm-stat-heading p, .cm-stat-heading > span, .cm-stat-panel-heading > span { font-size: 11px; color: var(--cm-muted); }
.cm-stat-heading p { margin-top: 6px; }
.cmemory .cm-stat-totals { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; margin: 24px 0; padding: 21px 0; background: var(--cm-soft); border: 1px solid var(--cm-line); border-radius: 12px; }
.cm-stat-totals > div { padding: 0 24px; border-right: 1px solid var(--cm-line); }
.cm-stat-totals > div:last-child { border-right: 0; }
.cm-stat-totals dt { font-size: 11px; }
.cm-stat-totals dd { font-size: 34px; line-height: 1.5; font-weight: 620; letter-spacing: -1px; font-variant-numeric: tabular-nums; }
.cm-stat-totals small { font-size: 11px; font-weight: 400; margin-left: 7px; color: var(--cm-muted); }
.cm-stat-filters { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 20px; }
.cmemory .cm-stat-filters button { min-height: 29px; padding: 3px 11px; font-size: 11px; color: var(--cm-muted); border-radius: 6px; }
.cmemory .cm-stat-filters button[aria-pressed=true] { color: var(--cm-accent); border-color: color-mix(in srgb, var(--cm-accent) 35%, var(--cm-line)); background: var(--cm-soft); }
.cm-stat-filters i { display: inline-block; width: 7px; height: 7px; border-radius: 2px; }
.cm-stat-sent { background: var(--cm-sent); fill: var(--cm-sent); }
.cm-stat-mentioned { background: var(--cm-mentioned); fill: var(--cm-mentioned); }
.cm-stat-reply { background: var(--cm-reply); fill: var(--cm-reply); }
.cm-stat-other { background: var(--cm-other); fill: var(--cm-other); }
.cm-stat-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.cm-stat-panel { min-width: 0; border: 1px solid var(--cm-line); padding: 20px; border-radius: 11px; }
.cm-stat-panel h3 { margin: 0 0 17px; font-size: 13px; }
.cm-stat-panel-heading > span { white-space: nowrap; font-size: 10px; }
.cm-stat-row { display: grid; grid-template-columns: minmax(90px, .9fr) minmax(70px, 1fr) 25px; align-items: center; gap: 11px; padding: 8px 0; font-size: 11px; }
.cm-stat-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cm-stat-track { display: block; background: var(--cm-surface); height: 13px; overflow: hidden; border-radius: 4px; }
.cm-stat-stack { display: flex; height: 100%; overflow: hidden; border-radius: 4px; }
.cm-stat-stack i { height: 100%; min-width: 0; }
.cm-stat-row strong { text-align: right; font-size: 11px; font-weight: 550; font-variant-numeric: tabular-nums; }
.cm-stat-trend { display: block; width: 100%; height: auto; margin-top: 24px; overflow: visible; }
.cm-stat-trend line { stroke: var(--cm-line); stroke-dasharray: 4 4; }
.cm-stat-axis { font-size: 15px; fill: var(--cm-muted); }
.cmemory .cm-stat-footnote { font-size: 10px; line-height: 1.85; color: var(--cm-muted); margin-top: 13px; }
.cm-stat-empty { font-size: 12px; color: var(--cm-muted); padding: 35px 0; }
.cm-stat-bottom { margin-top: 22px; }
.cmemory .cm-stat-memory { display: block; margin: 13px 0 0; }
.cm-stat-memory > div { display: flex; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid var(--cm-line); font-size: 11px; }
.cm-stat-memory > div:last-child { border-bottom: 0; }
.cm-stat-memory dd { font-variant-numeric: tabular-nums; font-weight: 600; }
.cm-stat-agent-counts { font-size: 11px; color: var(--cm-muted); margin-bottom: 14px !important; }
.cm-stat-task { margin: 17px 0; }
.cm-stat-task > div:first-child { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12px; }
.cm-stat-task > div:first-child span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cm-stat-task small { color: var(--cm-muted); white-space: nowrap; }
.cm-stat-task-time { display: flex; gap: 10px; align-items: center; margin-top: 8px; }
.cm-stat-task-time > .cm-stat-track { flex: 1; height: 6px; }
.cm-stat-task-time strong { min-width: 75px; text-align: right; color: var(--cm-muted); font-size: 10px; font-weight: 400; font-variant-numeric: tabular-nums; }
.cm-stat-task-fill { display: block; height: 100%; background: var(--cm-accent); border-radius: 4px; }
@container (max-width: 1050px) {
  .cmemory-overview { grid-template-columns: 1fr 1fr; gap: 20px; }
  .cmemory-overview-intro { grid-column: 1 / -1; }
  .cmemory .cmemory-overview-stats { border-left: 0; padding-left: 0; }
  .cmemory-tabs { gap: 17px; }
}
@container (max-width: 760px) {
  .cmemory-header { align-items: flex-start; flex-wrap: wrap; gap: 18px; }
  .cmemory-header > .cmemory-actions { margin-left: 63px; }
  .cmemory-directory { max-width: 100%; border-left: 0; padding-left: 0; order: 3; flex-basis: 100%; }
  .cmemory-with-detail { grid-template-columns: 1fr; gap: 18px; }
  .cmemory-library-heading > div > span { display: none; }
  .cmemory-overview h2 { font-size: 16px; }
  .cm-stat-grid { grid-template-columns: 1fr; }
  .cm-stat-totals > div { padding: 0 16px; }
  .cm-stat-totals dd { font-size: 28px; }
  .cmemory-dream-flow { grid-template-columns: 1fr; }
  .cmemory-dream-flow li { border-right: 0; border-bottom: 1px solid var(--cm-line); padding: 17px 20px; }
  .cmemory-dream-flow li:last-child { border-bottom: 0; }
}
@container (max-width: 480px) {
  .cmemory-brand { gap: 11px; }
  .cmemory-brand-icon { width: 40px; height: 40px; border-radius: 12px; }
  .cmemory h1 { font-size: 22px; }
  .cmemory-header > .cmemory-actions { margin-left: 0; }
  .cmemory-projectbar { padding: 12px; gap: 9px; }
  .cmemory-projectbar label { flex-wrap: wrap; }
  .cmemory-count { margin-left: 0; }
  .cmemory-overview { padding: 20px 17px; gap: 18px; }
  .cmemory-overview-intro { align-items: flex-start; }
  .cmemory-overview-symbol { display: none; }
  .cmemory .cmemory-overview-stats { grid-column: 1 / -1; }
  .cmemory-overview-queue { grid-column: 1 / -1; border-top: 1px solid var(--cm-line); padding-top: 10px; }
  .cmemory-toolbar > .cmemory-search { flex-basis: 100%; }
  .cmemory-toolbar > select, .cmemory-toolbar > button { flex: 1; }
  .cmemory-dream-heading { flex-direction: column; gap: 14px; }
  .cmemory-task-card { padding: 18px 16px; }
  .cmemory-row-meta time { margin-left: 0; flex-basis: 100%; }
  .cmemory-memory-row { padding-left: 32px; padding-right: 7px; }
  .cmemory-memory-row::before { left: 10px; }
  .cmemory-knowledge > form { grid-template-columns: 1fr; padding: 18px; }
  .cmemory-knowledge > form > label:first-child { grid-column: auto; }
  .cmemory .cm-stat-totals { grid-template-columns: 1fr 1fr; gap: 18px 0; }
  .cm-stat-totals > div:nth-child(2) { border-right: 0; }
  .cm-stat-heading { align-items: flex-start; flex-direction: column; gap: 8px; }
  .cm-stat-panel { padding: 16px; }
  .cmemory-setup { padding: 18px; }
  .cmemory-modal { padding: 23px; }
}
@media (prefers-color-scheme: dark) {
  .cmemory { --cm-bg: var(--dsw-alias-bg-base, #1b1e25); --cm-surface: var(--dsw-alias-bg-layer-1, #232832); --cm-ink: var(--dsw-alias-label-primary, #e1e7f2); --cm-muted: var(--dsw-alias-label-tertiary, #9aa6bb); --cm-line: var(--dsw-alias-border-l3, #353d4c); }
  .cmemory button.cmemory-primary { background: #596fd9; border-color: #596fd9; }
}
@media (prefers-reduced-motion: reduce) { .cmemory button { transition: none; } }
`;
