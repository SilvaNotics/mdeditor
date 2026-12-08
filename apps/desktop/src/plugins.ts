import { invoke } from '@tauri-apps/api/core';

export type OptionValue = string | number | boolean;
export type Options = Record<string, OptionValue>;
export type PluginLabel = { label: string; labels?: Record<string, string> };
export type PluginOption = PluginLabel & { id: string; default?: OptionValue } & (
  { type: 'string' | 'multiline' | 'boolean' } |
  { type: 'integer'; min?: number; max?: number } |
  { type: 'choice'; choices: (PluginLabel & { value: string })[] }
);
export type PluginAction = {
  id: string; kind: 'import' | 'export' | 'transform'; title: string;
  optionGroups?: (PluginLabel & { fields: string[] })[];
  options?: PluginOption[]; preview?: boolean; prepare?: boolean; extension?: string;
};
export type Plugin = { id: string; version: string; name: string; actions: PluginAction[] };
export type Inventory = { plugins: { manifest: Plugin; enabled: boolean; customPython: boolean; environment: 'ready' | 'pending' }[]; errors: string[] };
export type PluginSelection = {
  plugin: Plugin; action: PluginAction; text: string | null; file: number | null;
  name: string; apply: (text: string) => void;
};
export type Management = { op: 'list' | 'configure' } | { op: 'install'; replace: boolean } |
  { op: 'enable' | 'disable' | 'remove' | 'repair'; id: string } | { op: 'interpreter'; id: string; reset: boolean };
export const emptyInventory: Inventory = { plugins: [], errors: [] };
export const managePlugins = <T>(request: Management) => invoke<T>('plugin_manage', { request });

export function pluginEnvironmentError(detail: string) {
  if (detail.startsWith('environment-setup: ')) return 'environment-setup';
  if (detail.startsWith('missing-dependency: ')) return 'missing-dependency';
}

export function changedLines(before: string, after: string) {
  const old = before.split('\n'), next = after.split('\n');
  let first = 0, last = 0;
  while (first < old.length && first < next.length && old[first] === next[first]) first++;
  while (last < old.length - first && last < next.length - first && old.at(-1 - last) === next.at(-1 - last)) last++;
  return [old.slice(first, old.length - last).join('\n'), next.slice(first, next.length - last).join('\n')];
}
