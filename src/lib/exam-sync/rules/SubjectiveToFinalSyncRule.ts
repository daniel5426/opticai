import { IMPORTED_COPY_FLAG } from '@/lib/imported-exam-seed';
import { SyncRule, FieldChange, SyncContext, FieldUpdates } from '../types';

const TARGET = 'final-prescription';

// Field of the subjective card (without its eye): field of the final prescription card. That card has one prism per eye,
// so the subjective's horizontal prism goes there under either of its names and a vertical prism has no place. The ADD
// is not on the subjective card, and the exam's PD is kept equal in all its cards apart from this setting (exam-pd.ts).
const EYE_FIELDS: Record<string, string> = {
  sph: 'sph',
  cyl: 'cyl',
  ax: 'ax',
  pris: 'pris',
  pr_h: 'pris',
  base: 'base',
  base_h: 'base',
  va: 'va',
  j: 'j',
};

const FIELD_MAPPING: Record<string, string> = {
  comb_va: 'comb_va',
  ...Object.fromEntries(['r', 'l'].flatMap(eye =>
    Object.entries(EYE_FIELDS).map(([source, target]) => [`${eye}_${source}`, `${eye}_${target}`]))),
};

const text = (value: unknown) => String(value ?? '').trim();
const sameValue = (a: unknown, b: unknown) =>
  text(a) === text(b) || (text(a) !== '' && text(b) !== '' && Number(text(a)) === Number(text(b)));

/** Writes what is entered in an exam's subjective card into the final prescription card of the same exam. */
export class SubjectiveToFinalSyncRule implements SyncRule {
  id = 'subjective-to-final-sync';

  isEnabled(context: SyncContext): boolean {
    // The setting keeps the name it was stored under when the target was the final subjective card.
    return !!context.userSettings.sync_subjective_to_final_subjective;
  }

  shouldRun(change: FieldChange, context: SyncContext): boolean {
    if (change.modelName !== 'subjective' || !(change.fieldName in FIELD_MAPPING)) return false;
    const source = context.activeInstanceData[change.instanceId];
    return !!source && context.isOwnBlock(String(context.activeInstanceId), source);
  }

  execute(change: FieldChange, context: SyncContext): FieldUpdates {
    const targetField = FIELD_MAPPING[change.fieldName];
    // Leaving a field reports its value again, at most written differently. That is no reason to replace a final value
    // that was since changed by hand.
    const unchanged = sameValue(change.previousValue, change.newValue);
    const updates: FieldUpdates = {};

    const processBucket = (instanceId: string, data: Record<string, any>) => {
      Object.entries(data || {}).forEach(([key, block]) => {
        // Under the bare type there may be only the empty block kept for every card type.
        const isCard = key.startsWith(`${TARGET}-`) || (key === TARGET && block?.card_instance_id);
        if (!isCard || !block || block.__deleted || block[IMPORTED_COPY_FLAG] || !context.isOwnBlock(instanceId, block)) return;
        if (unchanged && !sameValue(block[targetField], change.newValue)) return;
        (updates[instanceId] ??= {})[key] = { [targetField]: change.newValue };
      });
    };

    if (context.activeInstanceId != null) {
      processBucket(String(context.activeInstanceId), context.activeInstanceData);
    }
    // The other layout tabs of this exam; no other exam's data is in here.
    Object.entries(context.otherInstancesData).forEach(([instanceId, data]) => {
      if (instanceId !== String(context.activeInstanceId)) processBucket(instanceId, data);
    });

    return updates;
  }
}
