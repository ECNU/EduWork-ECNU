// Seed example files only on Linux after publisher bootstrap.
export function withLinuxExamples(source) {
  const anchor = "  if(settings.configurationOwnership==='publisher')await access(paths.config)"
  if (source.split(anchor).length !== 2 || source.includes(anchor + "\n  if (process.platform === 'linux'"))
    throw new Error('Unexpected Linux bootstrap')
  return source.replace(anchor, anchor + `
  if (process.platform === 'linux' && settings.configurationOwnership === 'publisher' && !process.env.EDUWORK_CONFIG_FILE)
    await initializeUserConfig({ product: paths.product, config: paths.config })`)
}
