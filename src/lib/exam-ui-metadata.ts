import { CardRow } from "@/pages/exam-detail/types";
import {
  normalizeNpcExamData,
  normalizeNpcExamDataKey,
} from "@/lib/npc-compatibility";
import { normalizeMaddoxRodExamData } from "@/lib/maddox-compatibility";
import { reshapeSoftopticPhoriaGridExamData } from "@/lib/softoptic-phoria-tabs";
import { PrismAxisCompatibility } from "@/lib/prism-axis-compatibility";

export const EXAM_DATA_UI_KEY = "__ui";

export type TabMetadataComponentType =
  | "cover-test"
  | "old-refraction"
  | "old-refraction-extension";

export interface ExamCardTabMetadata {
  id: string;
  index: number;
  type?: string;
}

export interface ExamDataUiMetadata {
  tabsByCard?: Record<string, ExamCardTabMetadata[]>;
}

export type ExamDataWithUiMetadata = Record<string, any> & {
  [EXAM_DATA_UI_KEY]?: ExamDataUiMetadata;
};

const TAB_DEFAULTS_BY_TYPE: Record<
  TabMetadataComponentType,
  Record<string, unknown>
> = {
  "cover-test": {
    deviation_type: null,
    deviation_direction: null,
    fv_1: null,
    fv_2: null,
    nv_1: null,
    nv_2: null,
  },
  "old-refraction": {
    r_glasses_type: "",
    l_glasses_type: "",
  },
  "old-refraction-extension": {
    r_glasses_type: "",
    l_glasses_type: "",
  },
};

const DEFAULT_OLD_REFRACTION_TYPE = "רחוק";
const OLD_REFRACTION_PREFIX = "old-refraction-";
const OLD_REFRACTION_EXTENSION_PREFIX = "old-refraction-extension";

const OLD_REFRACTION_CONTENT_FIELDS = [
  "r_sph",
  "r_cyl",
  "r_ax",
  "r_pris",
  "r_base",
  "r_va",
  "r_ad",
  "r_j",
  "l_sph",
  "l_cyl",
  "l_ax",
  "l_pris",
  "l_base",
  "l_va",
  "l_ad",
  "l_j",
  "comb_va",
  "comb_j",
  "r_pr_h",
  "l_pr_h",
  "r_base_h",
  "l_base_h",
  "r_pr_v",
  "l_pr_v",
  "r_base_v",
  "l_base_v",
  "r_pd_far",
  "l_pd_far",
  "comb_pd_far",
  "r_pd_close",
  "l_pd_close",
  "comb_pd_close",
];

export const getTabsByCardKey = (
  type: TabMetadataComponentType,
  cardId: string,
) => `${type}:${cardId}`;

export const getTabDataKey = (
  type: TabMetadataComponentType,
  cardId: string,
  tabId: string,
) => `${type}-${cardId}-${tabId}`;

export const getExamDataUi = (
  examData: Record<string, any> | null | undefined,
): ExamDataUiMetadata => {
  const ui = (examData as ExamDataWithUiMetadata | null | undefined)?.[
    EXAM_DATA_UI_KEY
  ];
  return ui && typeof ui === "object" ? ui : {};
};

export const sortTabMetadata = (tabs: ExamCardTabMetadata[]) =>
  [...tabs].sort((a, b) => {
    const indexDiff = (Number(a.index) || 0) - (Number(b.index) || 0);
    if (indexDiff !== 0) return indexDiff;
    return String(a.id).localeCompare(String(b.id));
  });

/** Where an old refraction's values were pulled from (see old-refraction-source). */
export const OLD_REFRACTION_SOURCE = "__source";

const getOldRefractionTabType = (
  data: Record<string, any> | null | undefined,
) => {
  const rightType = data?.r_glasses_type;
  const leftType = data?.l_glasses_type;
  const type =
    rightType != null && String(rightType).trim() !== "" ? rightType : leftType;
  return type != null && String(type).trim() !== ""
    ? String(type)
    // A blank type was not chosen yet, and a pulled prescription may name none: neither is assumed to be for
    // distance. Only an old exam that has no type field at all is.
    : type === "" || data?.[OLD_REFRACTION_SOURCE] ? undefined : DEFAULT_OLD_REFRACTION_TYPE;
};

const normalizeTabMetadataDefaults = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardId: string,
  tabs: ExamCardTabMetadata[],
) => {
  if (type !== "old-refraction" && type !== "old-refraction-extension") return tabs;

  return tabs.map((tab) => {
    const tabData = examData[getTabDataKey(type, cardId, tab.id)];
    return {
      ...tab,
      type: tab.type || getOldRefractionTabType(tabData),
    };
  });
};

const backfillOldRefractionTabDataDefaults = (
  examData: Record<string, any>,
  type: "old-refraction" | "old-refraction-extension",
  cardId: string,
  tabs: ExamCardTabMetadata[],
) => {
  let next = examData;
  let changed = false;

  tabs.forEach((tab) => {
    const key = getTabDataKey(type, cardId, tab.id);
    const tabData = next[key];
    if (!tabData || typeof tabData !== "object") return;

    const tabType = tab.type || getOldRefractionTabType(tabData);
    if (!tabType) return;
    const hasRightType =
      tabData.r_glasses_type != null &&
      String(tabData.r_glasses_type).trim() !== "";
    const hasLeftType =
      tabData.l_glasses_type != null &&
      String(tabData.l_glasses_type).trim() !== "";

    if (hasRightType && hasLeftType) return;

    if (!changed) {
      next = { ...next };
      changed = true;
    }

    next[key] = {
      ...tabData,
      ...(!hasRightType ? { r_glasses_type: tabType } : {}),
      ...(!hasLeftType ? { l_glasses_type: tabType } : {}),
    };
  });

  return { examData: next, changed };
};

export const getMetadataTabsForCard = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardId: string,
): ExamCardTabMetadata[] | null => {
  const tabs =
    getExamDataUi(examData).tabsByCard?.[getTabsByCardKey(type, cardId)];
  if (!Array.isArray(tabs)) return null;
  return sortTabMetadata(
    tabs
      .filter((tab) => tab && typeof tab.id === "string" && tab.id !== "")
      .map((tab, index) => ({
        id: tab.id,
        index: Number.isFinite(Number(tab.index)) ? Number(tab.index) : index,
        ...(tab.type ? { type: tab.type } : {}),
      })),
  );
};

export const deriveLegacyTabsForCard = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardId: string,
): ExamCardTabMetadata[] => {
  const prefix = `${type}-${cardId}-`;
  return Object.keys(examData || {})
    .filter((key) => key.startsWith(prefix))
    .map((key) => {
      const data = examData[key] || {};
      const id = key.slice(prefix.length);
      return {
        id,
        index: Number(data.tab_index ?? 0) || 0,
        ...(type === "old-refraction" || type === "old-refraction-extension"
          ? { type: getOldRefractionTabType(data) }
          : {}),
      };
    })
    .filter((tab) => tab.id !== "")
    .sort((a, b) => {
      const indexDiff = a.index - b.index;
      if (indexDiff !== 0) return indexDiff;
      return a.id.localeCompare(b.id);
    });
};

export const getTabsForCard = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardId: string,
) =>
  getMetadataTabsForCard(examData, type, cardId) ??
  deriveLegacyTabsForCard(examData, type, cardId);

export const setTabsForCard = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardId: string,
  tabs: ExamCardTabMetadata[],
) => {
  const key = getTabsByCardKey(type, cardId);
  const currentUi = getExamDataUi(examData);
  const nextTabsByCard = { ...(currentUi.tabsByCard || {}) };
  const normalizedTabs = sortTabMetadata(tabs).map((tab, index) => ({
    id: tab.id,
    index,
    ...(tab.type ? { type: tab.type } : {}),
  }));

  if (normalizedTabs.length > 0) {
    nextTabsByCard[key] = normalizedTabs;
  } else {
    delete nextTabsByCard[key];
  }

  return {
    ...examData,
    [EXAM_DATA_UI_KEY]: {
      ...currentUi,
      tabsByCard: nextTabsByCard,
    },
  };
};

const collectCardIdsByType = (
  cardRows: CardRow[],
  type: TabMetadataComponentType,
) => {
  const ids: string[] = [];
  cardRows.forEach((row) => {
    row.cards.forEach((card) => {
      if (card.type === type) ids.push(card.id);
    });
  });
  return ids;
};

const isMeaningfulOldRefractionData = (
  data: Record<string, any> | null | undefined,
) =>
  !!data &&
  OLD_REFRACTION_CONTENT_FIELDS.some((field) => {
    const value = data[field];
    return value != null && String(value).trim() !== "";
  });

const isRefractionTabDataKey = (
  key: string,
  type: "old-refraction" | "old-refraction-extension",
) =>
  type === "old-refraction-extension"
    ? key.startsWith(`${OLD_REFRACTION_EXTENSION_PREFIX}-`)
    : key.startsWith(OLD_REFRACTION_PREFIX) &&
      !key.startsWith(OLD_REFRACTION_EXTENSION_PREFIX);

const buildRefractionMetadataKeyMap = (
  examData: Record<string, any>,
  type: "old-refraction" | "old-refraction-extension",
) => {
  const keyToCardId = new Map<string, string>();
  const tabsByCard = getExamDataUi(examData).tabsByCard || {};

  Object.entries(tabsByCard).forEach(([key, tabs]) => {
    const metadataPrefix = `${type}:`;
    if (!key.startsWith(metadataPrefix) || !Array.isArray(tabs)) return;
    const cardId = key.slice(metadataPrefix.length);
    tabs.forEach((tab) => {
      if (tab?.id) {
        keyToCardId.set(
          getTabDataKey(type, cardId, tab.id),
          cardId,
        );
      }
    });
  });

  return keyToCardId;
};

const resolveRefractionCardIdFromKey = (
  key: string,
  data: Record<string, any>,
  metadataKeyMap: Map<string, string>,
  type: "old-refraction" | "old-refraction-extension",
) => {
  if (typeof data.card_id === "string" && data.card_id.trim() !== "") {
    return data.card_id;
  }

  const metadataCardId = metadataKeyMap.get(key);
  if (metadataCardId) return metadataCardId;

  if (!isRefractionTabDataKey(key, type)) return null;
  const prefix = `${type}-`;
  const suffix = key.slice(prefix.length);
  const tabId = data.card_instance_id;
  if (tabId != null && String(tabId) !== "" && suffix.endsWith(`-${tabId}`)) {
    return suffix.slice(0, -String(tabId).length - 1) || suffix;
  }

  return null;
};

const rebindOrphanedRefractionTabsForRows = (
  examData: Record<string, any>,
  cardRows: CardRow[],
  type: "old-refraction" | "old-refraction-extension",
) => {
  const visibleCardIds = collectCardIdsByType(cardRows, type);
  if (visibleCardIds.length === 0) return { examData, changed: false };

  const visibleCardIdSet = new Set(visibleCardIds);
  const emptyTargetCardIds = visibleCardIds.filter(
    (cardId) => getTabsForCard(examData, type, cardId).length === 0,
  );
  if (emptyTargetCardIds.length === 0) return { examData, changed: false };

  const metadataKeyMap = buildRefractionMetadataKeyMap(examData, type);
  const sourceOrderByCardId = new Map<string, number>();

  Object.entries(examData).forEach(([key, value], order) => {
    if (!isRefractionTabDataKey(key, type)) return;
    if (!value || typeof value !== "object") return;

    const cardId = resolveRefractionCardIdFromKey(
      key,
      value as Record<string, any>,
      metadataKeyMap,
      type,
    );
    if (!cardId || visibleCardIdSet.has(cardId)) return;
    if (!sourceOrderByCardId.has(cardId))
      sourceOrderByCardId.set(cardId, order);
  });

  const sourceGroups = Array.from(sourceOrderByCardId.entries())
    .map(([cardId, order]) => {
      const tabs = getTabsForCard(examData, type, cardId).filter(
        (tab) => {
          const key = getTabDataKey(type, cardId, tab.id);
          return !!examData[key] && typeof examData[key] === "object";
        },
      );
      const hasMeaningfulData = tabs.some((tab) =>
        isMeaningfulOldRefractionData(
          examData[getTabDataKey(type, cardId, tab.id)],
        ),
      );
      return { cardId, order, tabs, hasMeaningfulData };
    })
    .filter((group) => group.tabs.length > 0 && group.hasMeaningfulData)
    .sort((a, b) => a.order - b.order);

  if (sourceGroups.length === 0) return { examData, changed: false };

  let next = examData;
  let changed = false;

  emptyTargetCardIds.forEach((targetCardId, index) => {
    const sourceGroup = sourceGroups[index];
    if (!sourceGroup) return;

    if (!changed) {
      next = { ...next };
      changed = true;
    }

    const movedTabs: ExamCardTabMetadata[] = [];

    sourceGroup.tabs.forEach((tab, tabIndex) => {
      const sourceKey = getTabDataKey(
        type,
        sourceGroup.cardId,
        tab.id,
      );
      const targetKey = getTabDataKey(type, targetCardId, tab.id);
      const sourceData = next[sourceKey];
      if (!sourceData || typeof sourceData !== "object") return;

      delete next[sourceKey];
      next[targetKey] = {
        ...(sourceData as Record<string, any>),
        card_id: targetCardId,
        card_instance_id: tab.id,
        tab_index: tabIndex,
      };
      movedTabs.push({ ...tab, index: tabIndex });
    });

    if (movedTabs.length > 0) {
      next = setTabsForCard(next, type, sourceGroup.cardId, []);
      next = setTabsForCard(next, type, targetCardId, movedTabs);
    }
  });

  return { examData: next, changed };
};

export const ensureTabsMetadataForRows = (
  examData: Record<string, any>,
  cardRows: CardRow[],
) => {
  let next = examData;
  let changed = false;

  (["cover-test", "old-refraction", "old-refraction-extension"] as const).forEach((type) => {
    collectCardIdsByType(cardRows, type).forEach((cardId) => {
      const metadataTabs = getMetadataTabsForCard(next, type, cardId);
      const rawTabs =
        metadataTabs ?? deriveLegacyTabsForCard(next, type, cardId);
      if (rawTabs.length === 0) return;

      const tabs = normalizeTabMetadataDefaults(next, type, cardId, rawTabs);
      const missingMetadata = !metadataTabs;
      const missingOldRefractionTypes =
        (type === "old-refraction" || type === "old-refraction-extension") &&
        rawTabs.some((tab, index) => tab.type !== tabs[index].type);

      if (missingMetadata || missingOldRefractionTypes) {
        next = setTabsForCard(next, type, cardId, tabs);
        changed = true;
      }

      if (type === "old-refraction" || type === "old-refraction-extension") {
        const backfilled = backfillOldRefractionTabDataDefaults(
          next,
          type,
          cardId,
          tabs,
        );
        next = backfilled.examData;
        changed = changed || backfilled.changed;
      }
    });
  });

  return { examData: next, changed };
};

export const ensureLayoutDataForRows = (
  examData: Record<string, any>,
  cardRows: CardRow[],
  layoutInstanceId: number,
) => {
  const phoriaNormalized = reshapeSoftopticPhoriaGridExamData(examData);
  const hasLegacyNpcData = Object.keys(examData).some(
    (key) => normalizeNpcExamDataKey(key) !== key,
  );
  const npcMaddoxNormalized = normalizeMaddoxRodExamData(
    normalizeNpcExamData(phoriaNormalized.examData),
  );
  const prismNormalized =
    PrismAxisCompatibility.normalizeExamData(npcMaddoxNormalized);
  const prismAxisChanged =
    JSON.stringify(npcMaddoxNormalized) !== JSON.stringify(prismNormalized);
  const normalizedTabs = ensureTabsMetadataForRows(prismNormalized, cardRows);
  const recoveredOldRefraction = rebindOrphanedRefractionTabsForRows(
    normalizedTabs.examData,
    cardRows,
    "old-refraction",
  );
  const recoveredOldRefractionExtension = rebindOrphanedRefractionTabsForRows(
    recoveredOldRefraction.examData,
    cardRows,
    "old-refraction-extension",
  );
  let next = recoveredOldRefractionExtension.examData;
  let changed =
    phoriaNormalized.changed ||
    hasLegacyNpcData ||
    prismAxisChanged ||
    normalizedTabs.changed ||
    recoveredOldRefraction.changed ||
    recoveredOldRefractionExtension.changed;
  const firstCardKeyByType: Record<string, string> = {};

  const ensureMutable = () => {
    if (!changed) {
      next = { ...next };
      changed = true;
    }
  };

  cardRows.forEach((row) => {
    row.cards.forEach((card) => {
      if (!card?.type || !card.id) return;

      const type = card.type;
      const key = `${type}-${card.id}`;
      let cardData = next[key];

      if (cardData) {
        if (!firstCardKeyByType[type]) {
          firstCardKeyByType[type] = key;
        }
      } else {
        ensureMutable();

        const baseData = next[type];
        if (
          !firstCardKeyByType[type] &&
          baseData &&
          typeof baseData === "object"
        ) {
          cardData = {
            ...baseData,
            layout_instance_id: baseData.layout_instance_id ?? layoutInstanceId,
            card_instance_id: card.id,
          };
        } else {
          cardData = {
            layout_instance_id: layoutInstanceId,
            card_instance_id: card.id,
          };
        }

        next[key] = cardData;

        if (!firstCardKeyByType[type]) {
          firstCardKeyByType[type] = key;
        }
      }

      if (
        type === "cover-test" ||
        type === "old-refraction" ||
        type === "old-refraction-extension"
      ) {
        const tabs = getTabsForCard(next, type, card.id);
        if (tabs.length === 0) {
          ensureMutable();
          const tabId = `${card.id}-default`;
          // An old exam's values keep the type they were always shown with; an empty card has none yet.
          const tabType = type !== "cover-test" && isMeaningfulOldRefractionData(cardData)
            ? getOldRefractionTabType(cardData)
            : undefined;
          const tabKey = getTabDataKey(type, card.id, tabId);
          next[tabKey] = {
            ...TAB_DEFAULTS_BY_TYPE[type],
            ...(tabType ? { r_glasses_type: tabType, l_glasses_type: tabType } : {}),
            ...(cardData && typeof cardData === "object" ? cardData : {}),
            card_instance_id: tabId,
            card_id: card.id,
            tab_index: 0,
            layout_instance_id:
              cardData?.layout_instance_id ?? layoutInstanceId,
          };
          next = setTabsForCard(next, type, card.id, [
            {
              id: tabId,
              index: 0,
              ...(tabType ? { type: tabType } : {}),
            },
          ]);
        }
      }
    });
  });

  Object.entries(firstCardKeyByType).forEach(([type, key]) => {
    const canonicalCardData = next[key];
    const legacyAlias = next[type];
    if (!legacyAlias) {
      ensureMutable();
      next[type] = canonicalCardData;
      return;
    }
    if (
      typeof legacyAlias === "object" &&
      typeof canonicalCardData === "object" &&
      !legacyAlias.card_instance_id &&
      canonicalCardData.card_instance_id
    ) {
      ensureMutable();
      next[type] = {
        ...legacyAlias,
        card_instance_id: canonicalCardData.card_instance_id,
      };
    }
  });

  return { examData: next, changed };
};

export const getTabsMetadataSignature = (
  examData: Record<string, any>,
  type: TabMetadataComponentType,
  cardRows: CardRow[],
) => {
  const cardIds = collectCardIdsByType(cardRows, type);
  const ui = getExamDataUi(examData);
  const metaParts = cardIds.map((cardId) => {
    const key = getTabsByCardKey(type, cardId);
    const tabs = ui.tabsByCard?.[key];
    if (Array.isArray(tabs)) {
      return `${key}:${tabs
        .map((tab) => `${tab.id}:${tab.index}:${tab.type || ""}`)
        .join(",")}`;
    }

    const legacyTabs = deriveLegacyTabsForCard(examData, type, cardId);
    return `${key}:legacy:${legacyTabs
      .map((tab) => `${tab.id}:${tab.index}:${tab.type || ""}`)
      .join(",")}`;
  });
  return metaParts.join("|");
};
