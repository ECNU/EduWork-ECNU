export const packages = {
  layout: '@chatecnu-work/dsh-ecnu-ui-layout',
  workspace: '@chatecnu-work/dsh-ecnu-ui-workspace',
}
const once = (text, from, to) => {
  if (text.split(from).length !== 2) throw Error('DSH RC5 UI anchor changed: ' + from.slice(0, 100))
  return text.replace(from, to)
}
export function adapt(kind, path, source) {
  if (kind === 'layout') {
    if (path === 'src/client/index.ts') {
      source = once(source, "'main': { kind: 'keyed'; scope: 'root' }", "'main': { kind: 'keyed'; scope: 'root' }\n    'main.top': { kind: 'list'; scope: 'root' }")
      source = once(source, "'main': { kind: 'keyed', scope: 'root' },", "'main': { kind: 'keyed', scope: 'root' },\n        'main.top': { kind: 'list', scope: 'root' },")
    }
    if (path === 'src/client/AppFrame.tsx') {
      source = once(source, "PropsRenderSlots<'sidebar' | 'main' |", "PropsRenderSlots<'sidebar' | 'main.top' | 'main' |")
      source = once(source, '<CenterColumn inert={drawerOpen}>{main}</CenterColumn>', "<CenterColumn inert={drawerOpen}>{renderSlot('main.top', {})}{main}</CenterColumn>")
    }
  }
  if (kind === 'workspace') {
    if (path === 'src/client/contract/slots.ts') {
      source = once(source, "'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }", "'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }\n    'sidebar.workspaces.content': { kind: 'hoc'; scope: 'root'; owner: { wide: boolean } }\n    'sidebar.workspaces.group.actions': { kind: 'list'; scope: 'root'; owner: { workspaceID: string } }")
      source = once(source, "| 'sidebar.workspaces.directoryFlow'\n    | 'sidebar.workspaces.session.row.action'", "| 'sidebar.workspaces.directoryFlow'\n    | 'sidebar.workspaces.content'\n    | 'sidebar.workspaces.group.actions'\n    | 'sidebar.workspaces.session.row.action'")
    }
    if (path === 'src/client/index.ts') source = once(source,
      "'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },",
      "'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },\n        'sidebar.workspaces.content': { kind: 'hoc', scope: 'root' },\n        'sidebar.workspaces.group.actions': { kind: 'list', scope: 'root', inline: true },")
    if (path === 'src/client/rows/WorkspaceBrowser.tsx') {
      source = once(source, 'export function WorkspaceBrowser(', 'function WorkspaceBrowserBase(')
      source = once(source, '<GroupProjectRow\n', '<GroupProjectRow\n          renderSlot={renderSlot}\n')
      source += "\nexport function WorkspaceBrowser(props: WorkspaceBrowserProps) { return props.renderSlot('sidebar.workspaces.content', { wide: props.wide }, { children: <WorkspaceBrowserBase {...props} /> }) }\n"
    }
    if (path === 'src/client/rows/Rows.tsx') {
      source = once(source, "'useWorkspaceAccess' | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'>", "'useWorkspaceAccess' | 'renderSlot' | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'>")
      source = once(source, '  renderFactorySlot, useContextMenuOpener, useContextMenu,', '  renderSlot, renderFactorySlot, useContextMenuOpener, useContextMenu,')
      source = once(source, '<span className={css.title}>{label}</span>\n      </span>', '<span className={css.title}>{label}</span>\n      </span>\n      {row.workspaceId !== undefined && renderSlot(\'sidebar.workspaces.group.actions\', { workspaceID: row.workspaceId })}')
    }
    if (path === 'src/client/rows/WorkspaceBrowser.module.css') source += `
/* School cloud navigation opts into the sidebar's existing outer scrollport. */
:global([data-sidebar-workspace-flow="outer"]) .root:not(.rail) { max-height: none; height: auto; }
:global([data-sidebar-workspace-flow="outer"]) .root:not(.rail) .listArea {
  flex: none; overflow: visible; scrollbar-gutter: auto;
  padding-right: calc(var(--dsh-sidebar-inline-padding) - 2px);
}
:global([data-sidebar-scrollport]:has([data-sidebar-workspace-flow="outer"])) { scrollbar-width: auto !important; }
:global([data-sidebar-scrollport]:has([data-sidebar-workspace-flow="outer"])::-webkit-scrollbar) { display: block !important; width: var(--dsh-scrollbar-width,6px); }
@supports not selector(::-webkit-scrollbar) {
  :global([data-sidebar-scrollport]:has([data-sidebar-workspace-flow="outer"])) { scrollbar-width: thin !important; }
}
`
  }
  return source
}
