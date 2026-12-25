import type {
  DispatchOptions,
  GenericAgentModelInfo,
  GenericCliAgentId,
  PermissionMode,
  ResumeOptions,
} from '../../types.js';

export interface CliAgentProfile {
  id: GenericCliAgentId;
  displayName: string;
  shortName: string;
  vendor: string;
  jobPrefix: string;
  envVar: string;
  binaryCandidates: string[];
  cliCommandHint: string;
  defaultModel: string;
  models: GenericAgentModelInfo[];
  supportsWorktree?: boolean;
  supportsResume?: boolean;
  buildDispatchArgs: (opts: DispatchOptions, permissionMode: PermissionMode) => string[];
  buildResumeArgs?: (opts: ResumeOptions, sessionId: string, permissionMode: PermissionMode) => string[];
}

export const CLI_AGENT_PROFILES: Record<GenericCliAgentId, CliAgentProfile> = {
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    shortName: 'OpenCode',
    vendor: 'OpenCode',
    jobPrefix: 'oc',
    envVar: 'OPENCODE_BIN',
    binaryCandidates: ['opencode'],
    cliCommandHint: 'opencode run --format json',
    defaultModel: 'opencode-default',
    supportsResume: true,
    models: [
      {
        id: 'openai/gpt-5.4',
        displayName: 'OpenAI GPT-5.4',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'google/gemini-3.1-pro',
        displayName: 'Gemini 3.1 Pro',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
      {
        id: 'deepseek/deepseek-reasoner',
        displayName: 'DeepSeek Reasoner',
        supportedReasoningLevels: [],
        defaultReasoningLevel: null,
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const args = ['run', '--format', 'json'];
      if (permissionMode !== 'read-only') args.push('--auto');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      args.push(opts.prompt);
      return args;
    },
    buildResumeArgs(opts, sessionId, permissionMode) {
      const args = ['run', '--format', 'json', '--session', sessionId];
      if (permissionMode !== 'read-only') args.push('--auto');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      args.push(opts.prompt);
      return args;
    },
  },

  'grok-build': {
    id: 'grok-build',
    displayName: 'Grok Build',
    shortName: 'Grok',
    vendor: 'xAI',
    jobPrefix: 'gb',
    envVar: 'GROK_BUILD_BIN',
    binaryCandidates: ['grok-build', 'grok'],
    cliCommandHint: 'grok -p --output-format streaming-json',
    defaultModel: 'grok-code-fast',
    supportsResume: true,
    models: [
      {
        id: 'grok-4',
        displayName: 'Grok 4',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
      {
        id: 'grok-code-fast',
        displayName: 'Grok Code Fast',
        supportedReasoningLevels: ['low', 'medium'],
        defaultReasoningLevel: 'medium',
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const args = ['-p', opts.prompt, '--output-format', 'streaming-json', '--no-auto-update'];
      if (permissionMode !== 'read-only') args.push('--always-approve');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
    buildResumeArgs(opts, sessionId, permissionMode) {
      const args = [
        '-p',
        opts.prompt,
        '--resume',
        sessionId,
        '--output-format',
        'streaming-json',
        '--no-auto-update',
      ];
      if (permissionMode !== 'read-only') args.push('--always-approve');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  'muse-code': {
    id: 'muse-code',
    displayName: 'Muse Code',
    shortName: 'Muse',
    vendor: 'Meta',
    jobPrefix: 'mc',
    envVar: 'MUSE_CODE_BIN',
    binaryCandidates: ['muse-code', 'muse'],
    cliCommandHint: 'muse exec --json',
    defaultModel: 'muse-spark',
    supportsResume: false,
    models: [
      {
        id: 'muse-spark',
        displayName: 'Muse Spark',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'muse-spark-pro',
        displayName: 'Muse Spark Pro',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
    ],
    buildDispatchArgs(opts) {
      const args = ['exec', opts.prompt, '--json'];
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  zocode: {
    id: 'zocode',
    displayName: 'ZCode',
    shortName: 'ZCode',
    vendor: 'Zhipu / ZCode',
    jobPrefix: 'zc',
    envVar: 'ZOCODE_BIN',
    binaryCandidates: ['zcode', 'zocode'],
    cliCommandHint: 'zcode --prompt --json',
    defaultModel: 'glm-5',
    supportsResume: false,
    models: [
      {
        id: 'glm-5',
        displayName: 'GLM-5',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'glm-4.7-code',
        displayName: 'GLM-4.7 Code',
        supportedReasoningLevels: [],
        defaultReasoningLevel: null,
      },
    ],
    buildDispatchArgs(opts) {
      const args = ['--prompt', opts.prompt, '--json'];
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  'kimi-work': {
    id: 'kimi-work',
    displayName: 'Kimi Work',
    shortName: 'Kimi',
    vendor: 'Moonshot AI',
    jobPrefix: 'kw',
    envVar: 'KIMI_WORK_BIN',
    binaryCandidates: ['kimi-work', 'kimi', 'kimi-cli'],
    cliCommandHint: 'kimi --prompt --output-format stream-json',
    defaultModel: 'kimi-k2.5',
    supportsResume: true,
    models: [
      {
        id: 'kimi-k2.5',
        displayName: 'Kimi K2.5',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'kimi-k2-thinking',
        displayName: 'Kimi K2 Thinking',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const args = ['--prompt', opts.prompt, '--output-format', 'stream-json'];
      if (permissionMode !== 'read-only') args.push('--yolo');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
    buildResumeArgs(opts, sessionId, permissionMode) {
      const args = ['--prompt', opts.prompt, '--session', sessionId, '--output-format', 'stream-json'];
      if (permissionMode !== 'read-only') args.push('--yolo');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  qoder: {
    id: 'qoder',
    displayName: 'Qoder',
    shortName: 'Qoder',
    vendor: 'Alibaba / Qoder',
    jobPrefix: 'qd',
    envVar: 'QODER_BIN',
    binaryCandidates: ['qoder', 'qodercli'],
    cliCommandHint: 'qoder -p --output-format stream-json',
    defaultModel: 'qoder-default',
    supportsResume: false,
    models: [
      {
        id: 'qwen3-coder-plus',
        displayName: 'Qwen3 Coder Plus',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'qwen3-max',
        displayName: 'Qwen3 Max',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
    ],
    buildDispatchArgs(opts) {
      const args = ['-p', opts.prompt, '--output-format', 'stream-json'];
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  hermes: {
    id: 'hermes',
    displayName: 'Hermes',
    shortName: 'Hermes',
    vendor: 'Nous / Hermes',
    jobPrefix: 'hm',
    envVar: 'HERMES_BIN',
    binaryCandidates: ['hermes'],
    cliCommandHint: 'hermes chat -q -Q',
    defaultModel: 'hermes-default',
    supportsWorktree: true,
    supportsResume: false,
    models: [
      {
        id: 'hermes-4-405b',
        displayName: 'Hermes 4 405B',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
      {
        id: 'hermes-4-70b',
        displayName: 'Hermes 4 70B',
        supportedReasoningLevels: ['low', 'medium'],
        defaultReasoningLevel: 'medium',
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const args = ['chat', '-q', opts.prompt, '-Q'];
      if (permissionMode !== 'read-only') args.push('--yolo');
      if (opts.worktree) args.push('--worktree');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  cursor: {
    id: 'cursor',
    displayName: 'Cursor',
    shortName: 'Cursor',
    vendor: 'Cursor',
    jobPrefix: 'cur',
    envVar: 'CURSOR_AGENT_BIN',
    binaryCandidates: ['cursor-agent', 'agent'],
    cliCommandHint: 'cursor-agent -p --output-format stream-json',
    defaultModel: 'auto',
    supportsResume: true,
    models: [
      {
        id: 'composer-1',
        displayName: 'Cursor Composer',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'gpt-5.4',
        displayName: 'GPT-5.4',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
      {
        id: 'gemini-3.1-pro',
        displayName: 'Gemini 3.1 Pro',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'high',
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const args = ['-p', opts.prompt, '--output-format', 'stream-json', '--stream-partial-output'];
      if (permissionMode !== 'read-only') args.push('--force');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
    buildResumeArgs(opts, sessionId, permissionMode) {
      const args = [
        '-p',
        opts.prompt,
        '--resume',
        sessionId,
        '--output-format',
        'stream-json',
        '--stream-partial-output',
      ];
      if (permissionMode !== 'read-only') args.push('--force');
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      return args;
    },
  },

  'minimax-code': {
    id: 'minimax-code',
    displayName: 'MiniMax Code',
    shortName: 'MiniMax',
    vendor: 'MiniMax',
    jobPrefix: 'mm',
    envVar: 'MINIMAX_CODE_BIN',
    binaryCandidates: ['mcode', 'minimax-code'],
    cliCommandHint: 'mcode exec --output-format stream-json',
    defaultModel: 'minimax-m2.5',
    supportsResume: true,
    models: [
      {
        id: 'minimax-m2.5',
        displayName: 'MiniMax M2.5',
        supportedReasoningLevels: ['low', 'medium', 'high'],
        defaultReasoningLevel: 'medium',
      },
      {
        id: 'minimax-m2.5-highspeed',
        displayName: 'MiniMax M2.5 Highspeed',
        supportedReasoningLevels: [],
        defaultReasoningLevel: null,
      },
    ],
    buildDispatchArgs(opts, permissionMode) {
      const perm =
        permissionMode === 'danger-full-access'
          ? 'full'
          : permissionMode === 'workspace-write'
            ? 'smart'
            : 'off';
      const args = ['exec', '--output-format', 'stream-json', '--permission', perm];
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      args.push(opts.prompt);
      return args;
    },
    buildResumeArgs(opts, _sessionId, permissionMode) {
      const perm =
        permissionMode === 'danger-full-access'
          ? 'full'
          : permissionMode === 'workspace-write'
            ? 'smart'
            : 'off';
      const args = ['exec', '--continue', '--output-format', 'stream-json', '--permission', perm];
      if (opts.model?.trim()) args.push('--model', opts.model.trim());
      args.push(opts.prompt);
      return args;
    },
  },
};
