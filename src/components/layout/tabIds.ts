import type { TabId } from '../../lib/constants';

/** DOM ids that tie the toolbar tabs (`role="tab"`) to the tab panel in App (`role="tabpanel"`). */
export const mainTabDomId = (id: TabId) => `main-tab-${id}`;
export const mainPanelDomId = (id: TabId) => `main-tabpanel-${id}`;
