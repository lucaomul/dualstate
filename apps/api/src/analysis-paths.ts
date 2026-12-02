export const isSource = (path: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path);
export const isProjectConfig = (path: string) => path === 'tsconfig.json' || path.endsWith('/tsconfig.json');
export const isAnalysisInput = (path: string) => isSource(path) || isProjectConfig(path);
