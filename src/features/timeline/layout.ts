/** Timeline pixel layout constants (shared by the timeline components). */
export const GUTTER_W = 140;
export const RULER_H = 30;
export const ROW_H = 24;
/** Minimum height of one sub-lane when windows of the same type overlap. */
export const SUB_LANE_H = 14;
/** Hitbox gutter buttons (row minus its 1px border) and section toggles meet the 24×24 px target size. */
export const HITBOX_ROW_H = 25;
export const SECTION_H = 24;
/** Extra frames drawn (dimmed) past the end of the move. */
export const TAIL_FRAMES = 12;
/** Width below which a block's resize handles move outside it so the body stays draggable. */
export const SMALL_BLOCK_PX = 14;
export const HANDLE_W = 6;

export const HITBOX_COLOR = '#f97316';
export const PHASE_COLORS: Record<'startup' | 'active' | 'recovery' | 'neutral', string> = {
  startup: '#facc15',
  active: '#ef4444',
  recovery: '#3b82f6',
  neutral: '#8391ab',
};
