# Exam Layout Engine Current

Last Updated: 2026-12-31

## Exam controls in v1.0.122

With `sync_subjective_to_final_subjective` enabled, changing a subjective measurement copies the corresponding sphere, cylinder, axis, horizontal prism and base, VA or J to the exam’s final prescription cards. A later change to the same field replaces a manual final value. Leaving an unchanged field preserves the manual edit. Imported copies are excluded.

Cylinder steppers stop at zero in the preferred notation. An opposite sign entered manually stays visible with a warning and a single-eye transpose action on supported cards. Contact lens cards also accept minus cylinder under the plus preference, and keratometer measurements accept either sign. Optional list fields have a clear button. Clearing VA removes its letter modifier too. Deleting a layout clears its references using the indexes introduced in revision 0089.

## Local exam changes (2026-12-29)

Staff can add layouts during an exam, browse a client's earlier exams and choose a prescription when adding an order. Exam names are independent of the clinic's suggestions. Search includes the saved name and the names of attached layouts. Compact prescriptions and old reference cards participate in saves again.

New exams look for pupillary distance in the client's orders and up to 12 recent exams. A same-day order takes priority. Edits propagate across the exam's own layouts while imported copies retain their measurements. Final glasses prescriptions include VA and J, and contact prescriptions include lens type and model. Orders hide an addition already included in the sphere when the recorded calculation agrees with the current values.

## Summary

The exam system is the heaviest and most custom part of the renderer. It is layout-driven, metadata-heavy, and backed by unified exam data APIs rather than many narrow per-tab API calls.

## Main Components

- [`src/components/exam/ExamCardRenderer.tsx`](/Users/danielbenassaya/Code/personal/opticai/src/components/exam/ExamCardRenderer.tsx)
- [`src/components/exam/ExamLayoutRenderer.tsx`](/Users/danielbenassaya/Code/personal/opticai/src/components/exam/ExamLayoutRenderer.tsx)
- [`src/lib/exam-component-registry.ts`](/Users/danielbenassaya/Code/personal/opticai/src/lib/exam-component-registry.ts)
- [`src/lib/exam-field-mappings.ts`](/Users/danielbenassaya/Code/personal/opticai/src/lib/exam-field-mappings.ts)
- Existing deep-dive reference: [`docs/EXAM_CARD_ARCHITECTURE.md`](/Users/danielbenassaya/Code/personal/opticai/docs/EXAM_CARD_ARCHITECTURE.md)

## Current Behavior

- Exam cards are rendered from layout rows and item metadata.
- Preferred card widths use the 1280px reference grid in the viewer, preview, and editor. Empty columns collapse first, then widened cards shrink to their minimums before the row scrolls. This affects rendering only, so wider panes restore the saved sizes and the cards stay mounted.
- Cards can be positioned to the edge of the available row. Dragging within a row stops at adjacent cards. The existing version-2 layout records the occupied columns and keeps fractional card positions and widths.
- Imported OpticPlus cards keep one stable display arrangement instead of changing their widths and rows with the pane.
- Migration note: Not needed; existing layouts load directly. Use the updated editor when saving layouts with positions beyond the original 24 columns or fractional spans.
- Many card types support multi-instance or tabbed behavior.
- Unified exam data is loaded and saved by layout instance.
- Specialized optimized inputs try to reduce render churn on large forms.
- Card additions must follow the extension contract in [`docs/EXAM_CARD_ARCHITECTURE.md`](/Users/danielbenassaya/Code/personal/opticai/docs/EXAM_CARD_ARCHITECTURE.md), including shared field definitions, renderer/registry/mapping wiring, compatibility handling, verification, and payload documentation.

## Local exam controls (2026-12-20)

Quick Pick is a clinic preference under optometry exam settings. It defaults to off. Enabling it gives staff a wheel for VA, J and prism base, and search in supported long lists. Opening an empty VA list or wheel highlights 6/12 at the standard six-metre distance without recording a measurement. OptiTech free-text cells still accept typing. The separate + and − letter controls work in either mode.

Contact lens base curves use two decimals in exams and inventory. In the old contact lens card, stepping up from empty starts BC at 7.50 and DIAM at 5.0. Stored measurements are unchanged.

## Current Risks

- Build output shows code-splitting intent is undermined by static imports in the renderer.
- This subsystem is large and central to client value, so it is a `P0` audit focus.
- The existing implementation has strong domain depth but limited automated protection.
- Launch validation must include create, edit, save, layout switching, and order/referral handoff paths.
