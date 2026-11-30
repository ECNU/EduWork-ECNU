export const styles = `
.ecnu-announcements{flex-shrink:0;margin:12px 16px 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary);max-height:30vh;overflow:auto}
.ecnu-announcement{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid color-mix(in srgb,#c99732 30%,transparent);background:color-mix(in srgb,#d8a936 7%,var(--dsw-alias-bg-base,#fff));border-radius:9px;margin-bottom:6px}
.ecnu-announcement>svg{color:#aa7e29;flex:none;margin-top:2px}.ecnu-announcement-content{flex:1;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.ecnu-announcement-close,.ecnu-announcement-more,.ecnu-announcement-collapse{border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;flex:none}
.ecnu-announcement-close{padding:3px;display:flex;border-radius:4px}.ecnu-announcement-close:hover{background:var(--dsw-alias-interaction-bg-hover,rgba(0,0,0,.05))}.ecnu-announcement-more{padding:2px;text-decoration:underline;text-underline-offset:3px;white-space:nowrap}.ecnu-announcement-collapse{float:right;padding:3px 8px}
`
