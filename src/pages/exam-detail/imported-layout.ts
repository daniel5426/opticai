import { examComponentRegistry } from "@/lib/exam-component-registry";
import { applyOptitechGlassesCheckView } from "@/lib/optitech-glasses-check";
import { applyOptitechContactCheckView } from "@/lib/optitech-contact-check";
import { applyOptitechVisionCheckView } from "@/lib/optitech-vision-check";
import { isDefaultSoftopticSchirmer, softopticGridSlotCardId } from "@/lib/softoptic-exam-tabs";
import { isNonEmptyComponent, packCardsIntoGridItems, serializeGridLayoutData } from "./utils";

// Stored with an imported exam but not shown in its view: the compact prescription repeats the imported
// final prescription, and old-ref is a retired card.
const HIDDEN_IMPORTED_TYPES = new Set(["compact-prescription", "old-ref"]);

/**
 * A layout for exam data that has none of its own (imported SoftOptic/OptiTech exams):
 * a card for every filled component, packed into a grid. The exam page and its quick preview share it.
 */
export const buildFullDataLayoutDataFromExamData = (
  examData: Record<string, any>,
  softoptic: boolean,
): string => {
  const cardDefs: { id: string; type: any; title?: string }[] = [];
  const added = new Set<string>();

  const resolveTabbedCardId = (
    type: "cover-test" | "old-refraction" | "old-refraction-extension",
    key: string,
    value: any,
  ) => {
    if (value?.card_id) return String(value.card_id);
    if (key === type) return String(value?.card_instance_id || type);

    const suffix = key.slice(type.length + 1);
    const tabId = value?.card_instance_id;
    if (tabId != null && String(tabId) !== "" && suffix.endsWith(`-${tabId}`)) {
      return suffix.slice(0, -String(tabId).length - 1) || suffix;
    }
    return suffix;
  };

  Object.entries(examData).forEach(([key, value]) => {
    if (!isNonEmptyComponent(key, value)) return;
    if (softoptic && isDefaultSoftopticSchirmer(key, value)) return;

    let type: string | null = null;
    let cardId: string | null = null;

    if (key.startsWith("notes-")) {
      type = "notes";
      cardId = key.replace("notes-", "");
    } else if (key.startsWith("cover-test-v2-")) {
      type = "cover-test-v2";
      cardId = key.slice("cover-test-v2-".length);
    } else if (key.startsWith("cover-test-")) {
      type = "cover-test";
      cardId = resolveTabbedCardId("cover-test", key, value);
    } else if (key.startsWith("old-refraction-extension-")) {
      type = "old-refraction-extension";
      cardId = resolveTabbedCardId("old-refraction-extension", key, value);
    } else if (key.startsWith("old-refraction-")) {
      type = "old-refraction";
      cardId = resolveTabbedCardId("old-refraction", key, value);
    } else {
      const registeredType = examComponentRegistry.matchExamComponentType(key);
      if (registeredType) {
        type = registeredType;
        cardId =
          softopticGridSlotCardId(registeredType, value as any) ??
          (key === registeredType
            ? registeredType === "cover-test" ||
              registeredType === "old-refraction" ||
              registeredType === "old-refraction-extension"
              ? (value as any)?.card_id || registeredType
              : (value as any)?.card_instance_id || registeredType
            : (value as any)?.card_id || key.replace(`${registeredType}-`, ""));
      }
    }

    if (!type || !cardId || HIDDEN_IMPORTED_TYPES.has(type)) return;
    const uniqueKey = `${type}:${cardId}`;
    if (added.has(uniqueKey)) return;
    added.add(uniqueKey);
    const title = (value as any)?.title;
    cardDefs.push({ id: cardId, type, ...(title ? { title } : {}) });
  });

  const viewCards = applyOptitechVisionCheckView(
    applyOptitechContactCheckView(applyOptitechGlassesCheckView(cardDefs, examData), examData),
    examData,
  );
  return viewCards.length
    ? serializeGridLayoutData(packCardsIntoGridItems(viewCards))
    : "[]";
};
