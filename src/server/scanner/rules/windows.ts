import type { Severity, WindowsScript } from '../../../shared/types';
import type { ScanContext } from '../context';

const EXT_TO_TYPE: Record<string, WindowsScript['type']> = {
  '.bat': 'bat',
  '.cmd': 'cmd',
  '.ps1': 'ps1',
  '.vbs': 'vbs',
};

const TYPE_INFO: Record<
  WindowsScript['type'],
  { severity: Severity; penalty: number; message: string; suggestion: string }
> = {
  bat: {
    severity: 'medium',
    penalty: 3,
    message: '批处理脚本依赖 cmd.exe，在 Linux / macOS / 默认 CI 镜像中无法直接执行。',
    suggestion: '提供等价的跨平台脚本（Node / Python / shell），或在 README 标注仅支持 Windows。',
  },
  cmd: {
    severity: 'medium',
    penalty: 3,
    message: 'cmd 脚本依赖 cmd.exe，在非 Windows 环境无法直接执行。',
    suggestion: '提供等价的跨平台脚本，或将命令收进 npm scripts / Makefile。',
  },
  ps1: {
    severity: 'low',
    penalty: 1,
    message: 'PowerShell 脚本在 Linux CI 中需要额外安装 pwsh，默认环境通常不可用。',
    suggestion: '补充 shell 版脚本，或在 README 说明 PowerShell 版本要求。',
  },
  vbs: {
    severity: 'medium',
    penalty: 2,
    message: 'VBScript 依赖 Windows Script Host，跨平台不可用且已被微软逐步淘汰。',
    suggestion: '用跨平台脚本替代，或明确标注该脚本仅用于 Windows 本地环境。',
  },
};

/**
 * Windows 专用脚本不需要读内容，按扩展名识别即可。
 * 全部列在统计里，风险列表只展示前 12 个，避免大仓库刷屏。
 */
export async function scanWindowsScripts(ctx: ScanContext): Promise<void> {
  const scripts = ctx.files.files
    .filter((file) => EXT_TO_TYPE[file.ext] !== undefined)
    .map((file) => ({ path: file.path, type: EXT_TO_TYPE[file.ext] }));

  ctx.facts.windowsScripts = scripts;

  for (const script of scripts.slice(0, 12)) {
    const info = TYPE_INFO[script.type];
    ctx.add({
      ruleId: `windows-${script.type}`,
      category: 'windows',
      severity: info.severity,
      title: `Windows 专用脚本：${script.path.split('/').pop()}`,
      message: info.message,
      file: script.path,
      suggestion: info.suggestion,
      penalty: info.penalty,
    });
  }

  if (scripts.length > 12) {
    ctx.add({
      ruleId: 'windows-more',
      category: 'windows',
      severity: 'info',
      title: `还有 ${scripts.length - 12} 个 Windows 脚本未展开`,
      message: '同类脚本过多，仅展示前 12 个。完整列表见“扫描统计”。',
      suggestion: '统一整理脚本目录，并提供跨平台替代方案。',
      penalty: 0,
      count: scripts.length - 12,
    });
  }
}
