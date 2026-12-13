export function verifyPackageSnes(options: {
  readonly cli: string;
  readonly workspace: string;
  readonly environment: NodeJS.ProcessEnv;
}): Promise<{
  readonly ok: true;
  readonly workflows: number;
  readonly rejections: number;
  readonly original_unchanged: true;
  readonly scope: string;
}>;
