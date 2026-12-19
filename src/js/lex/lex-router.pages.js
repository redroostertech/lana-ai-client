/* Lex UI — Router Page Descriptors
   Registry of all SPA-routed pages with their titles, nav identifiers,
   and page-specific scripts/stylesheets.

   Loaded before lex-router.js. Calls LexRouter.setPageDescriptors()
   once lex-router.js is ready.

   Standalone pages (dashboard, workspaces, settings-v2, admin/index,
   admin/users, admin/health, admin/organizations, admin/roles) have no
   descriptor — the router naturally ignores links to unknown pages,
   letting the browser do a full navigation.

   To add a new SPA page: add an entry to PAGE_DESCRIPTORS below.
   Scripts are loaded sequentially in order. Stylesheets are loaded in parallel.

   themed: true marks a fragment as checked in light and dark: while it shows, the shell's
   <html> follows the shared theme (js/lex/lex.theme.js). Fragments without it stay light.
   The theme batches add it page by page.
*/

(function () {
  'use strict';

  // =========================================================================
  // Page Descriptors
  // Key: path relative to src/ (no leading slash)
  // =========================================================================

  var PAGE_DESCRIPTORS = {
    // ── Dashboard ── (standalone page — no descriptor needed)

    // ── Workspaces ── (standalone page — no descriptor needed)

    'workspace-details.html': {
      title: 'Matter Details',
      activeNav: 'workspaces',
      scripts: [
        'js/lex/components/foundation/lex-breadcrumb.js',
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-metric.js',
        'js/lex/components/foundation/lex-detail-panel.js',
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/foundation/lex-text.js',
        'js/lex/components/foundation/lex-card.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/lex/components/foundation/lex-tabs.js',
        'js/lex/components/foundation/lex-accordion.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/form/lex-dropdown-btn.js',
        'js/lex/components/form/lex-checkbox.js',
        'js/lex/components/form/lex-toggle.js',
        'js/lex/components/form/lex-textarea.js',
        'js/lex/components/data/lex-table.js',
        'js/lex/components/data/lex-pagination.js',
        'js/lex/components/foundation/lex-progress-bar.js',
        'js/vendor/chart.js',
        'js/lex/components/data/lex-chart.js',
        'js/services/feature-tracker.js',
        'js/vendor/mammoth.min.js',
        'js/conflict-detection.js',
        'js/similar-matters-widget.js',
        'js/utils/document-lifecycle.js',
        'js/shared/document-type-names.js',
        'js/utils/metadata-formatter.js',
        'js/services/metadata-service.js',
        'js/vendor/marked.min.js',
        'js/components/document-metadata-viewer.js',
        'js/tiptap-bundle-built.js',
        'js/api/matter-notes-api.client.js',
        'js/api/matter-links-api.client.js',
        'js/api/matter-fields-api.client.js',
        'js/shared/note-labels.js',
        'js/shared/entity-links.js',
        'js/shared/matter-fields.js',
        'js/shared/custom-objects.js',
        'js/api/custom-objects-api.client.js',
        'js/matter-object-types.js',
        'js/shared/note-actions.js',
        'js/api/matter-makeup-api.client.js',
        'js/shared/form-values.js',
        'js/shared/pending-submit.js',
        'js/shared/server-form-fields.js',
        'js/shared/server-form.js',
        'js/shared/matter-tab-registry.js',
        'js/shared/matter-generic-tabs.js',
        'js/shared/task-actions.js',
        'js/shared/run-history.js',
        'js/shared/matter-runnables.js',
        'js/shared/makeup-switch.js',
        'js/shared/matter-runnables-panel.js',
        'js/shared/makeup-switch-dialog.js',
        'js/components/note-list.component.js',
        'js/components/note-editor.component.js',
        'js/shared/safe-url.js',
        'js/tasks/task-fields.model.js',
        'js/tasks/task-drawer.model.js',
        'js/tasks/task-drawer.js',
        'js/components/workspace-artifacts-view.js',
        'js/matter-notes.js',
        'js/vendor/pdf.min.js',
        'js/shared/safe-html.js',
        'js/shared/preview-frame-policy.js',
        'js/shared/file-content-errors.js',
        'js/services/docx-template-modal.js',
        'js/services/document-create-modal.js',
        'js/shared/title-switcher.js',
        'js/workspace-switcher.js',
        'js/workspace-billable-hours.js',
        'js/shared/library-column-filters.js',
        'js/admin/admin-table-kit.js',
        'js/shared/workspace-details-tables.js',
        'js/shared/feature-flags.js',
        'js/shared/engagement-letters.js',
        'js/components/engagement-letters-section.js',
        'js/shared/client-share.js',
        'js/components/client-share.js',
        'js/shared/client-share-fields.js',
        'js/components/client-share-fields.js',
        'js/components/engagement-template-setup.js',
        'js/components/template-upload.js',
        'js/shared/matter-assignee.js',
        'js/shared/task-assignee-access.js',
        'js/shared/data-fixes.js',
        'js/user-picker-modal.js',
        'js/shared/matter-payments.js',
        'js/components/matter-payments-section.js',
        'js/services/calendar-api.service.js',
        'js/matter-events.js',
        'js/shared/matter-delete-refusal.js',
        'js/workspace-details.js'
      ],
      stylesheets: [
        'css/task-drawer.css',
        'css/components/engagement-letters.css',
        'css/components/client-share.css',
        'css/components/matter-assignee.css',
        'css/components/document-metadata.css',
        'css/document-create-modal.css',
        'css/docx-template-modal.css',
        'css/matter-notes.css',
        'css/server-form.css',
        'css/matter-generic-tabs.css',
        'css/matter-object-types.css',
        'css/matter-runnables.css',
        'css/workspace-summary.css',
        'css/matter-events.css',
        'css/title-switcher.css',
        'css/lana-ask-btn.css'
      ]
    },

    'matters/timeline.html': {
      title: 'Matter Timeline',
      activeNav: 'workspaces',
      scripts: [
        'js/lex/components/form/lex-select.js'
      ],
      stylesheets: []
    },

    'document-library.html': {
      title: 'Document Library',
      activeNav: 'document-library',
      scripts: [
        'js/time-utils.js',
        'js/app-catalog.js',
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-card.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/foundation/lex-empty.js',
        'js/lex/components/data/lex-table.js',
        'js/services/document-create-modal.js',
        'js/shared/library-column-filters.js',
        'js/document-library.js',
        'js/companion-bridge-consent.js',
        'js/shared/safe-url.js',
        'js/shared/safe-html.js',
        'js/lex/chat/lex-chat.format.js',
        'js/lex/chat/lex-chat.conversations-api.js',
        'js/lex/chat/lex-chat.source.js',
        'js/lex/chat/lex-chat.message.js',
        'js/lex/chat/lex-chat-progress-events.js',
        'js/lex/chat/lex-chat.activity.js',
        'js/lex/chat/lex-chat.documents.js',
        'js/lex/chat/lex-chat.composer-mentions.js',
        'js/services/slash-commands.service.js',
        'js/lex/chat/lex-chat.composer-slash.js',
        'js/lex/chat/lex-chat.composer.js',
        'js/lex/chat/lex-chat.thread.js',
        'js/lex/chat/lex-chat.threads.js',
        'js/lex/chat/lex-chat.js',
        'js/lex/chat/lex-dynamic-card.renderer.js',
        'js/lex/chat/lex-agentic-plan-card.js',
        'js/lex/chat/lex-chat.index.js',
        'js/lex/components/chat/lex-lana-panel.js',
        'js/lex/components/layout/lex-lana-dock.js'
      ],
      stylesheets: [
        'css/lex-chat.css',
        'css/document-library.css',
        'css/document-create-modal.css',
        'css/companion-bridge-consent.css'
      ]
    },

    'document-library-templates.html': {
      title: 'Template Library',
      activeNav: 'library-templates',
      scripts: [
        'js/time-utils.js',
        'js/app-catalog.js',
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-card.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/lex/components/foundation/lex-empty.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/foundation/lex-spinner.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/data/lex-table.js',
        'js/shared/document-studio-templates-mapper.js',
        'js/document-studio-api.js',
        'js/services/document-create-modal.js',
        'js/shared/library-column-filters.js',
        'js/document-library-templates.js',
        'js/companion-bridge-consent.js',
        'js/shared/safe-url.js',
        'js/shared/safe-html.js',
        'js/lex/chat/lex-chat.format.js',
        'js/lex/chat/lex-chat.conversations-api.js',
        'js/lex/chat/lex-chat.source.js',
        'js/lex/chat/lex-chat.message.js',
        'js/lex/chat/lex-chat-progress-events.js',
        'js/lex/chat/lex-chat.activity.js',
        'js/lex/chat/lex-chat.documents.js',
        'js/lex/chat/lex-chat.composer-mentions.js',
        'js/services/slash-commands.service.js',
        'js/lex/chat/lex-chat.composer-slash.js',
        'js/lex/chat/lex-chat.composer.js',
        'js/lex/chat/lex-chat.thread.js',
        'js/lex/chat/lex-chat.threads.js',
        'js/lex/chat/lex-chat.js',
        'js/lex/chat/lex-dynamic-card.renderer.js',
        'js/lex/chat/lex-agentic-plan-card.js',
        'js/lex/chat/lex-chat.index.js',
        'js/lex/components/chat/lex-lana-panel.js',
        'js/lex/components/layout/lex-lana-dock.js'
      ],
      stylesheets: [
        'css/lex-chat.css',
        'css/document-library.css',
        'css/document-library-templates.css',
        'css/document-create-modal.css',
        'css/companion-bridge-consent.css'
      ]
    },

    'file-editor.html': {
      title: 'File Editor',
      activeNav: 'document-library',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/lex/components/form/lex-dropdown-btn.js',
        'js/time-utils.js',
        'js/app-catalog.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/file-editor/writer-tools.js',
        'js/file-editor/collaboration-tools.js',
        'js/file-editor/comment-mentions.js',
        'js/file-editor/sheet-engine.js',
        'js/services/document-review-api.service.js',
        'js/services/file-editor-collaboration-api.service.js',
        'js/services/file-editor-content-api.service.js',
        'js/shared/document-type-names.js',
        'js/lex/components/form/lex-toggle.js',
        'js/lex/components/form/lex-textarea.js',
        'js/shared/client-share.js',
        'js/components/client-share.js',
        'js/shared/client-share-fields.js',
        'js/components/client-share-fields.js',
        'js/file-editor.js',
        'js/companion-bridge-consent.js',
        'js/shared/safe-url.js',
        'js/shared/safe-html.js',
        'js/lex/chat/lex-chat.format.js',
        'js/lex/chat/lex-chat.conversations-api.js',
        'js/lex/chat/lex-chat.source.js',
        'js/lex/chat/lex-chat.message.js',
        'js/lex/chat/lex-chat-progress-events.js',
        'js/lex/chat/lex-chat.activity.js',
        'js/lex/chat/lex-chat.documents.js',
        'js/lex/chat/lex-chat.composer-mentions.js',
        'js/services/slash-commands.service.js',
        'js/lex/chat/lex-chat.composer-slash.js',
        'js/lex/chat/lex-chat.composer.js',
        'js/lex/chat/lex-chat.thread.js',
        'js/lex/chat/lex-chat.threads.js',
        'js/lex/chat/lex-chat.js',
        'js/lex/chat/lex-dynamic-card.renderer.js',
        'js/lex/chat/lex-agentic-plan-card.js',
        'js/lex/chat/lex-chat.index.js',
        'js/lex/components/chat/lex-lana-panel.js',
        'js/lex/components/layout/lex-lana-dock.js'
      ],
      stylesheets: [
        'css/lex-chat.css',
        'css/file-editor.css',
        'css/components/client-share.css',
        'css/companion-bridge-consent.css'
      ]
    },

    // ── Library (root matters list + Brainchild notes scope) ──
    'drive.html': {
      title: 'Library',
      activeNav: 'library',
      scripts: [
        // Lex components not globally loaded
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/form/lex-dropdown-btn.js',
        'js/lex/components/data/lex-table.js',
        'js/shared/library-column-filters.js',
        'js/shared/list-query-params.js',
        // Brainchild scope: shared mapper + promote builder + scope controller
        'js/shared/document-library-mapper.js',
        'js/shared/brainchild-promote-builder.js',
        'js/library/brainchild-scope.js',
        'js/shared/matter-delete-refusal.js',
        // Page controller
        'js/drive.js'
      ],
      stylesheets: [
        'css/drive.css',
        'css/library-brainchild.css'
      ]
    },

    // ── Folder (inside a matter — files, subfolders) ──
    'folder.html': {
      title: 'Folder',
      activeNav: 'library',
      scripts: [
        // Lex components not globally loaded
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/form/lex-dropdown-btn.js',
        'js/lex/components/form/lex-checkbox.js',
        'js/lex/components/form/lex-textarea.js',
        'js/shared/file-content-errors.js',
        // Page controller
        'js/folder.js'
      ],
      stylesheets: [
        'css/drive.css'
      ]
    },

    // ── Agents (LanaAgents app) ──
    // The LanaAgents app is now a true SPA with its own host shell and
    // hash-based routing under src/agents/index.html. It is NOT registered
    // with lex-router — navigation INTO the app is a full page load
    // (window.location.href = 'agents/index.html#<view>') and navigation
    // WITHIN the app goes through window.LanaAgentsApp.setView(). See
    // src/agents/README.md for details.

    'model-pricing.html': {
      title: 'Model Pricing',
      activeNav: 'admin',
      scripts: [
        // Lex components not globally loaded
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-card.js',
        'js/lex/components/foundation/lex-empty.js',
        'js/lex/components/foundation/lex-spinner.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-textarea.js',
        'js/lex/components/form/lex-select.js',
        // Page controller (MUST be last)
        'js/pages/model-pricing.js'
      ],
      stylesheets: [
        'css/model-pricing.css'
      ]
    },

    // ── Settings V2 ── (standalone page — no descriptor needed)

    // ── Help & Support ──
    'help.html': {
      title: 'Help & Support',
      activeNav: 'help',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/help.js'
      ],
      stylesheets: []
    },

    'faq.html': {
      title: 'FAQ',
      activeNav: 'help',
      scripts: [
        'js/faq.js'
      ],
      stylesheets: []
    },

    'open-source-licenses.html': {
      title: 'Open-source licenses',
      activeNav: 'help',
      scripts: [
        // Lex components not globally loaded
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-card.js',
        // Generated inventory (scripts/licenses/generate.js), then its pure helpers
        'js/pages/open-source-licenses.data.js',
        'js/pages/open-source-licenses.model.js',
        // Page controller (MUST be last)
        'js/pages/open-source-licenses.js'
      ],
      stylesheets: [
        'css/open-source-licenses.css'
      ]
    },

    'article.html': {
      title: 'Article',
      activeNav: 'help',
      scripts: [
        'js/article.js'
      ],
      stylesheets: []
    },

    // ── Search ──
    // search-conversations.html — standalone page (not routed)

    'search-results.html': {
      title: 'Search Result',
      activeNav: '',
      scripts: [
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-tabs.js',
        'js/search-result-detail.js'
      ],
      stylesheets: []
    },

    // ── Admin ──
    // admin/index.html — standalone page (not routed)

    // admin/users.html — standalone page (not routed)

    'admin/audit.html': {
      title: 'Audit Logs',
      activeNav: 'admin',
      scripts: [
        'js/utils/event-display-names.js'
      ],
      stylesheets: [
        'css/admin/audit.css'
      ]
    },

    'admin/sessions.html': {
      title: 'Active Sessions',
      activeNav: 'admin',
      scripts: [],
      stylesheets: [
        'css/vendor/fontawesome/css/all.min.css'
      ]
    },

    'admin/settings.html': {
      title: 'System Settings',
      activeNav: 'admin',
      scripts: [],
      stylesheets: [
        'css/vendor/fontawesome/css/all.min.css'
      ]
    },

    // admin/health.html — standalone page (not routed)
    // admin/organizations.html — standalone page (not routed)
    // admin/roles.html — standalone page (not routed)
    // admin/run-books.html — standalone page (not routed)

    'admin/roles_manager.html': {
      title: 'Role Manager',
      activeNav: 'admin',
      scripts: [],
      stylesheets: [
        'css/vendor/fontawesome/css/all.min.css'
      ]
    },

    'admin/integrations.html': {
      title: 'Integrations',
      activeNav: 'admin',
      scripts: [
        'js/services/feature-tracker.js'
      ],
      stylesheets: [
        'css/vendor/fontawesome/css/all.min.css'
      ]
    },

    'admin/reports-list.html': {
      title: 'Reports',
      activeNav: 'insights-reports',
      scripts: [
        'js/admin/report-builder.js',
        'js/admin/reports-list.model.js',
        'js/admin/reports-list.js'
      ],
      stylesheets: [
        'css/admin/reports-list.css',
        'css/admin/report-about.css'
      ]
    },

    'admin/report.html': {
      title: 'Report',
      activeNav: 'insights-reports',
      scripts: [
        'js/shared/current-pipeline-presentation.js',
        'js/shared/acquisition-source-presentation.js',
        'js/shared/opportunity-intake-presentation.js',
        'js/vendor/chart.js',
        'js/vendor/jspdf.umd.min.js',
        'js/vendor/jspdf.plugin.autotable.min.js',
        'js/vendor/marked.min.js',
        'js/drilldown-renderer.js',
        'js/shared/safe-url.js',
        'js/shared/safe-html.js',
        'js/shared/data-state.js',
        'js/admin/report-metric-card.js',
        'js/shared/dashboard-tiles.js',
        'js/shared/chart-points.js',
        'js/admin/report-builder.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/shared/report-objects.js',
        'js/shared/data-fixes.js',
        'js/shared/report-object-panel.js',
        'js/admin/reports-list.model.js',
        'js/shared/title-switcher.js',
        'js/admin/report.js'
      ],
      stylesheets: [
        'insights/raw-data-viewer.css',
        'css/title-switcher.css',
        'css/detail-page.css',
        'css/admin/report.css',
        'css/report-object-panel.css'
      ]
    },

    'admin/analytics.html': {
      title: 'Dashboard',
      activeNav: 'insights-dashboard',
      scripts: [
        'js/admin/dashboard-catalog.js',
        'js/admin/analytics-index.js'
      ],
      stylesheets: [
        'css/admin/insights-dashboard.css',
        'css/admin/admin-card-grid.css'
      ]
    },

    'admin/dashboard-library.html': {
      title: 'All dashboards',
      activeNav: 'insights-dashboards',
      scripts: [
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/foundation/lex-modal.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/shared/library-column-filters.js',
        'js/shared/metric-tables.js',
        'js/admin/dashboard-catalog.js',
        'js/shared/data-state.js',
        'js/lex/components/foundation/lex-breadcrumb.js',
        'js/shared/insights-breadcrumbs.js',
        'js/shared/dashboard-library-columns.js',
        'js/admin/dashboard-library.js'
      ],
      stylesheets: [
        'css/admin/insights-dashboard.css'
      ]
    },

    'admin/dashboard-detail.html': {
      title: 'Dashboard',
      activeNav: 'insights-dashboards',
      // Light and dark: the dashboard CSS reads only Lex tokens.
      themed: true,
      scripts: [
        'js/shared/current-pipeline-presentation.js',
        'js/shared/acquisition-source-presentation.js',
        'js/shared/opportunity-intake-presentation.js',
        'js/vendor/lottie_light.min.js',
        'js/lex/brand/lex-brand-animations.js',
        'js/lex/components/foundation/lex-brand-mark.js',
        'js/dashboard/metric-goal-comparison.js',
        'js/shared/data-state.js',
        'js/shared/dashboard-tiles.js',
        'js/shared/dashboard-period.js',
        'js/shared/load-state.js',
        'js/shared/metric-card-view.js',
        'js/shared/mini-charts.js',
        'js/shared/dashboard-layout.js',
        'js/shared/dashboard-cards.js',
        'js/shared/card-visuals.js',
        'js/shared/as-of-cards.js',
        'js/shared/lineage-view.js',
        'js/shared/insights-breadcrumbs.js',
        'js/settings-mappings.model.js',
        'js/shared/feature-flags.js',
        'js/shared/setup-banner.js',
        'js/shared/metric-detail-view.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/shared/report-objects.js',
        'js/shared/data-fixes.js',
        'js/shared/report-object-panel.js',
        'js/shared/title-switcher.js',
        'js/admin/dashboard-detail.js'
      ],
      stylesheets: [
        'css/admin/insights-dashboard.css',
        'css/title-switcher.css',
        'css/detail-page.css',
        'css/lex-motion.css',
        'css/mini-charts.css',
        'css/setup-banner.css',
        'css/report-object-panel.css'
      ]
    },

    'admin/metric_detail.html': {
      title: 'Metric Detail',
      // Opened from a dashboard: keep the Insights context with All dashboards lit.
      activeNav: 'insights-dashboards',
      scripts: [
        'js/lex/components/foundation/lex-tabs.js',
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/form/lex-input.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/data/lex-table.js',
        'js/shared/library-column-filters.js',
        'js/shared/metric-tables.js',
        'js/shared/data-state.js',
        'js/dashboard/metric-goal-comparison.js',
        'js/shared/metric-card-view.js',
        'js/shared/mini-charts.js',
        'js/shared/metric-detail-view.js',
        'js/shared/dashboard-period.js',
        'js/shared/lineage-view.js',
        'js/shared/insights-breadcrumbs.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/shared/report-objects.js',
        'js/shared/data-fixes.js',
        'js/shared/report-object-panel.js',
        'js/admin/metric-detail.js'
      ],
      stylesheets: [
        'css/admin/insights-dashboard.css',
        'css/mini-charts.css',
        'css/report-object-panel.css'
      ]
    },

    'admin/dashboard-builder.html': {
      title: 'Dashboard Builder',
      activeNav: 'insights-dashboards',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/admin/dashboard-builder.js'
      ],
      stylesheets: [
        'css/admin/insights-dashboard.css'
      ]
    },

    'admin/plugins.html': {
      title: 'Plugins',
      activeNav: 'admin',
      scripts: [
        'js/lex/components/foundation/lex-breadcrumb.js',
        'js/lex/components/foundation/lex-banner.js',
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/foundation/lex-tabs.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/data/lex-table.js',
        'js/shared/library-column-filters.js',
        'js/admin/admin-table-kit.js',
        'js/admin/admin-plugins.js'
      ],
      stylesheets: [
        'css/admin/admin-tables.css'
      ]
    },

    'admin/search-analytics.html': {
      title: 'Search Analytics',
      activeNav: 'admin',
      scripts: [
        'js/vendor/chart.js',
        'admin/js/search-analytics.js'
      ],
      stylesheets: []
    },

    'admin/relevance-labeling.html': {
      title: 'Relevance Labeling',
      activeNav: 'admin',
      scripts: [
        'admin/js/relevance-labeling.js'
      ],
      stylesheets: []
    },

    'admin/onboarding_management.html': {
      title: 'Onboarding Management',
      activeNav: 'admin',
      scripts: [
        'js/lex/components/form/lex-select.js'
      ],
      stylesheets: [
        'css/vendor/fontawesome/css/all.min.css'
      ]
    },

    // ── Integrations ──
    // data-connectors.html — standalone page (not routed)
    // firm-handbook.html - standalone page (not routed)

    'integrations/connector-viewer.html': {
      title: 'Connector',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/lex/components/form/lex-dropdown-btn.js',
        'js/utils/event-display-names.js',
        'js/services/feature-tracker.js',
        'js/activity-heatmap.js',
        'js/services/session-tracking-service.js'
      ],
      stylesheets: [
        'css/session-tracking.css'
      ]
    },

    'integrations/connector-crm.html': {
      title: 'CRM Connectors',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/connectors.js'
      ],
      stylesheets: []
    },

    'integrations/connector-documents.html': {
      title: 'Documents & Storage Connectors',
      activeNav: 'connectors',
      scripts: [],
      stylesheets: []
    },

    'integrations/connector-communications.html': {
      title: 'Communications Connectors',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/connectors.js'
      ],
      stylesheets: []
    },

    'integrations/connector-financial.html': {
      title: 'Financial Connectors',
      activeNav: 'connectors',
      scripts: [],
      stylesheets: []
    },

    'integrations/connector-case.html': {
      title: 'Case Management Connectors',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/connectors.js'
      ],
      stylesheets: []
    },

    'integrations/sync-status.html': {
      title: 'Sync Status',
      activeNav: 'connectors',
      scripts: [
        'js/connectors.js'
      ],
      stylesheets: []
    },

    'integrations/actionstep.html': {
      title: 'ActionStep Dashboard',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/chunked-uploader.js'
      ],
      stylesheets: []
    },

    'integrations/leadly.html': {
      title: 'Leadly CRM Dashboard',
      activeNav: 'connectors',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/chunked-uploader.js'
      ],
      stylesheets: []
    },

    // ── Workflows ──
    'workflows/dashboard.html': {
      title: 'Workflows',
      activeNav: 'workflows',
      scripts: [
        'js/workflows.js'
      ],
      stylesheets: []
    },

    'workflows/builder.html': {
      title: 'Workflow Builder',
      activeNav: 'workflows',
      scripts: [
        'js/lex/components/form/lex-select.js',
        'js/services/feature-tracker.js',
        'js/workflows.js',
        'js/workflow-builder.js',
        'js/vendor/drawflow.min.js'
      ],
      stylesheets: [
        'css/vendor/drawflow.min.css'
      ]
    },

    'workflows/templates.html': {
      title: 'Workflow Templates',
      activeNav: 'workflows',
      scripts: [
        'js/workflows.js'
      ],
      stylesheets: []
    },

    'workflows/active.html': {
      title: 'Active Workflows',
      activeNav: 'workflows',
      scripts: [
        'js/lex/components/foundation/lex-badge.js',
        'js/lex/components/foundation/lex-drawer.js',
        'js/lex/components/form/lex-select.js',
        'js/lex/components/data/lex-table.js',
        'js/shared/library-column-filters.js',
        'js/admin/admin-table-kit.js',
        'js/workflows.js',
        'js/pages/workflows-active.js'
      ],
      stylesheets: [
        'css/admin/admin-tables.css'
      ]
    },

    'workflows/execution-logs.html': {
      title: 'Execution Logs',
      activeNav: 'workflows',
      scripts: [
        'js/workflows.js'
      ],
      stylesheets: []
    },

    'workflows/follow-up-cadences.html': {
      title: 'Follow-up Cadences',
      activeNav: 'workflows',
      scripts: [
        'js/workflows.js'
      ],
      stylesheets: []
    },

    'workflows/retargeting.html': {
      title: 'Retargeting',
      activeNav: 'workflows',
      scripts: [
        'js/workflows.js'
      ],
      stylesheets: []
    },

    // ── Lex UI demo pages ──
    'lex-test.html': {
      title: 'Lex UI - Component Library',
      activeNav: 'lex-ui',
      scripts: [],
      stylesheets: [
        'css/lex-chat.css'
      ]
    },

    'lex-intent.html': {
      title: 'Lex UI - Intent Demo',
      activeNav: 'lex-ui',
      scripts: [],
      stylesheets: [
        'css/lex-chat.css'
      ]
    },

    // ── Docs ──
    'docs/api-documentation.html': {
      title: 'API Documentation',
      activeNav: '',
      scripts: [],
      stylesheets: []
    }
  };

  // =========================================================================
  // Wire into router (lex-router.js loads after this file)
  // =========================================================================

  // Store on window.Lex for immediate access by lex-router.js
  window.Lex = window.Lex || {};
  window.Lex._pageDescriptors = PAGE_DESCRIPTORS;

  // If router is already loaded, set immediately
  if (window.LexRouter) {
    window.LexRouter.setPageDescriptors(PAGE_DESCRIPTORS);
  } else {
    // Router not loaded yet — defer until it's ready
    // lex-router.js will check window.Lex._pageDescriptors on init
    document.addEventListener('DOMContentLoaded', function () {
      if (window.LexRouter) {
        window.LexRouter.setPageDescriptors(PAGE_DESCRIPTORS);
      }
    });
  }

})();
