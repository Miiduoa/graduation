/**
 * nuni 2026.12 interface kit (Figma library). Import from `../ui/kit` in redesigned
 * screens; legacy `ui/components` primitives stay for screens not yet migrated.
 * Documented in the redesign SHARED.md.
 */
export { kitType, kitSize, type KitTextRole } from './tokens';
export {
  ActionButton,
  ButtonPair,
  type ActionButtonProps,
  type ActionButtonVariant,
} from './ActionButton';
export { EntryRow, EntryGroup, type EntryRowProps } from './EntryRow';
export {
  StatusPill,
  type StatusPillProps,
  type StatusPillStatus,
  type StatusPillTone,
} from './StatusPill';
export { SummaryRow, SummaryCard, type SummaryRowProps, type SummaryCardProps } from './Summary';
export {
  FieldInput,
  FieldTextarea,
  FieldPicker,
  type FieldInputProps,
  type FieldTextareaProps,
  type FieldPickerProps,
} from './Field';
export { ActionFooter, type ActionFooterProps } from './ActionFooter';
export {
  PageTitle,
  SectionHeading,
  type PageTitleProps,
  type SectionHeadingProps,
} from './Headings';
export { NextActionCard, type NextActionCardProps } from './NextActionCard';
export { SegmentedTabs, type SegmentedTab, type SegmentedTabsProps } from './SegmentedTabs';
export {
  StatePanel,
  type StatePanelKind,
  type StatePanelAction,
  type StatePanelProps,
} from './StatePanel';
export { TaskCard, TimelineRow, type TaskCardProps, type TimelineRowProps } from './Rows';
export { ReviewPanel, type ReviewPanelProps } from './ReviewPanel';
