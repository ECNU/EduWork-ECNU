export const styles = `
.ecnu-announcements{flex-shrink:0;margin:12px 16px 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary);max-height:30vh;overflow:auto}
.ecnu-announcement{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid color-mix(in srgb,#c99732 30%,transparent);background:color-mix(in srgb,#d8a936 7%,var(--dsw-alias-bg-base,#fff));border-radius:9px;margin-bottom:6px}
.ecnu-announcement>svg{color:#aa7e29;flex:none;margin-top:2px}.ecnu-announcement-content{flex:1;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.ecnu-announcement-close,.ecnu-announcement-more,.ecnu-announcement-collapse{border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;flex:none}
.ecnu-announcement-close{padding:3px;display:flex;border-radius:4px}.ecnu-announcement-close:hover{background:var(--dsw-alias-interaction-bg-hover,rgba(0,0,0,.05))}.ecnu-announcement-more{padding:2px;text-decoration:underline;text-underline-offset:3px;white-space:nowrap}.ecnu-announcement-collapse{float:right;padding:3px 8px}
.ecnu-workbench{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
 .ecnu-workbench-tab{position:relative;display:flex;width:100%;height:100%;min-height:0;min-width:0;overflow:hidden}
.ecnu-workbench-surface{flex:1;min-height:0;position:relative}.ecnu-workbench-state{display:flex;height:100%;align-items:center;justify-content:center;flex-direction:column;gap:14px;padding:24px;box-sizing:border-box;text-align:center}
.ecnu-workbench-state p{max-width:440px;line-height:1.7}.ecnu-workbench-transfer{position:absolute;inset:0;display:grid;place-items:center;background:var(--dsw-alias-bg-base)}
`
