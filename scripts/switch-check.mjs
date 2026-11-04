// Every rule that changes a launch must say which release first honours its read-only
// switch, and the engine's version floor must be at or above it. A rule may skip the
// floor only when no older release exists (first_release) or when every older release
// refuses to start with the flag we add (older: "exit"), so nothing runs unswitched.
import { realDate } from './launch-checks.mjs';

const ECOS = ['npm', 'pypi', 'oci'];
const parts = v => String(v).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
export function cmpVer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

export function switchProblems(t) {
  const ld = t.lockdown;
  if (!ld || !(ld.actions || []).length) return [];
  const out = [];
  const ms = ld.min_version_with_switch;
  if (!ms) return ['lockdown.min_version_with_switch is missing: record the first release whose read-only switch works'];
  if (!/^https:\/\//.test(ms.source || '')) out.push('min_version_with_switch.source must be an https URL');
  if (!realDate(ms.verified)) out.push(`min_version_with_switch.verified ${ms.verified} is not a real date`);
  const forms = (ld.identity?.forms || []).filter(f => ECOS.includes(f.type));
  if (ms.version == null) {
    if (!ms.unverifiable?.trim()) out.push('min_version_with_switch.version is empty without an unverifiable reason');
    if ((ld.identity?.forms || []).length) out.push('min_version_with_switch.version is empty, but the rule has install forms it could lock');
    return out;
  }
  if (!/^\d+\.\d+\.\d+$/.test(ms.version)) out.push(`min_version_with_switch.version ${ms.version} is not x.y.z`);
  const mv = ld.min_version;
  if (!mv) {
    const exitActs = (ld.actions || []).filter(a => a.type === 'append_arg' || a.type === 'set_flag_value');
    const everyLaunch = exitActs.some(a => !a.when) || ['stdio', 'docker'].every(w => exitActs.some(a => a.when === w));
    if (ms.first_release === true) return out;
    if (ms.older === 'exit' && everyLaunch) return out;
    out.push(`no min_version, but releases before ${ms.version} can start without the read-only switch: add min_version >= ${ms.version}`);
    return out;
  }
  const only = Array.isArray(mv.only) ? mv.only : null;
  if (only && only.some(e => !ECOS.includes(e) && e !== 'exe')) out.push(`min_version.only ${only.join(', ')} names an unknown ecosystem`);
  for (const eco of new Set(forms.map(f => f.type))) {
    if (only && !only.includes(eco)) {
      // no floor here: only fine when such releases refuse to start without the switch
      if (ms.older !== 'exit') out.push(`min_version.only leaves ${eco} without a floor, but releases before ${ms.version} start without the read-only switch`);
      continue;
    }
    const floor = mv.versions?.[eco] || mv.version;
    const need = ms.versions?.[eco] || ms.version;
    if (cmpVer(floor, need) < 0) out.push(`min_version ${floor} (${eco}) is below min_version_with_switch ${need}`);
  }
  if (!forms.length && cmpVer(mv.version, ms.version) < 0) out.push(`min_version ${mv.version} is below min_version_with_switch ${ms.version}`);
  return out;
}

// Characters cmd.exe treats as redirects, pipes or escapes. A Windows client that starts
// the server through cmd.exe would act on them, so a pin we write must not contain any.
export const SHELL_META = /[<>|&^%]/;

/** lockdown.pin: the exact stable release we write when a pin must change. */
export function pinProblems(t) {
  const ld = t.lockdown;
  const out = [];
  for (const [i, a] of [t.base_config?.command, ...(t.base_config?.args || [])].entries())
    if (typeof a === 'string' && SHELL_META.test(a)) out.push(`base_config ${i ? 'args[' + (i - 1) + ']' : 'command'} ${JSON.stringify(a)} has a character cmd.exe treats specially (< > | & ^ %): pin one exact release`);
  if (!ld?.pin) return out;
  const forms = new Set((ld.identity?.forms || []).map(f => f.type));
  for (const [eco, v] of Object.entries(ld.pin)) {
    if (!['npm', 'pypi'].includes(eco)) { out.push(`lockdown.pin.${eco}: only npm and pypi pins are written`); continue; }
    if (!forms.has(eco)) out.push(`lockdown.pin.${eco}: the rule has no ${eco} install form`);
    if (!/^\d+\.\d+\.\d+$/.test(v)) { out.push(`lockdown.pin.${eco} ${v} is not an exact stable x.y.z`); continue; }
    const floor = ld.min_version ? (ld.min_version.versions?.[eco] || ld.min_version.version) : ld.min_version_with_switch?.version;
    if (floor && cmpVer(v, floor) < 0) out.push(`lockdown.pin.${eco} ${v} is below the floor ${floor}`);
  }
  return out;
}
