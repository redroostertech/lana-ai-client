/**
 * Contact Search Modal
 * Search for existing contacts across the organization and link them to a matter.
 * Supports role selection when linking via a lex-select per result.
 * Rendered in a lex-modal (requires lex-modal.js and lex-select.js on the page).
 *
 * open(matterId, { role, isPrimary, onCreateNew }) links for one role (an
 * engagement letter's missing client, for example): results default to that
 * role, contacts already linked with it are left out (the matter's own direct
 * contact stays pickable), the link is primary when isPrimary, and a
 * "Create a new contact" button hands over to onCreateNew.
 */

const ContactSearchModal = {
  modal: null,
  searchInput: null,
  resultsContainer: null,
  searchTimeout: null,
  currentMatterId: null,
  roles: [],
  selectedRoles: {},
  isOpen: false,
  linkRole: null,
  linkPrimary: false,
  onCreateNew: null,
  createButton: null,

  /**
   * Initialize the modal (call once on page load)
   */
  init() {
    if (this.modal) return true;
    // lex-modal.js may load after this script; open() retries init.
    if (!(window.customElements && window.customElements.get('lex-modal'))) {
      return false;
    }
    if (!document.getElementById('contactSearchModal')) {
      this.createModal();
    }

    this.modal = document.getElementById('contactSearchModal');
    this.searchInput = document.getElementById('contactSearchInput');
    this.resultsContainer = document.getElementById('contactSearchResults');
    this.createButton = document.getElementById('contactSearchCreateNew');
    if (this.createButton) {
      this.createButton.addEventListener('click', () => {
        const createNew = this.onCreateNew;
        this.close();
        if (typeof createNew === 'function') createNew();
      });
    }
    // Link buttons use one delegated listener (inline handlers are blocked by the page CSP).
    if (this.resultsContainer) {
      this.resultsContainer.addEventListener('click', (event) => {
        const button = event.target.closest('[data-link-contact]');
        if (!button || !this.resultsContainer.contains(button)) return;
        this.linkContact(button.getAttribute('data-link-contact'));
      });
    }

    this.setupEventListeners();
    return true;
  },

  /**
   * Create the modal HTML
   */
  createModal() {
    // lex-modal supplies the title, close button, backdrop, Escape and focus
    // trap. Content is set before the element connects so the component
    // captures it once.
    const modal = document.createElement('lex-modal');
    modal.id = 'contactSearchModal';
    modal.setAttribute('heading', 'Link Existing Contact');
    modal.setAttribute('size', 'lg');
    modal.setAttribute('hide-actions', '');
    modal.innerHTML = `
      <p class="text-sm text-gray-500 -mt-2 mb-4">Search contacts in your organization</p>
      <div class="relative mb-4">
        <input
          type="text"
          id="contactSearchInput"
          placeholder="Search by name, email, or company..."
          class="w-full pl-10 pr-4 py-3 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          autocomplete="off"
        >
        <svg class="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
        </svg>
      </div>
      <div id="contactSearchResults">
        <p class="text-gray-500 text-sm text-center py-8">Type at least 2 characters to search...</p>
      </div>
      <div class="flex justify-end mt-4">
        <lex-btn id="contactSearchCreateNew" variant="secondary" size="sm" hidden>Not listed? Create a new contact</lex-btn>
      </div>
    `;
    document.body.appendChild(modal);
  },

  /**
   * Set up event listeners
   */
  setupEventListeners() {
    this.searchInput.addEventListener('input', (e) => {
      clearTimeout(this.searchTimeout);
      const query = e.target.value.trim();

      if (query.length === 0) {
        this.renderEmpty('Type at least 2 characters to search...');
        return;
      }

      if (query.length < 2) {
        this.renderEmpty('Type at least 2 characters to search...');
        return;
      }

      this.searchTimeout = setTimeout(() => {
        this.performSearch(query);
      }, 300);
    });

    // The modal's close button, backdrop and Escape close it; reset state.
    this.modal.addEventListener('lex-close', () => this.close());

    // Role pickers are lex-selects; remember each contact's choice.
    this.resultsContainer.addEventListener('lex-change', (e) => {
      const select = e.target.closest ? e.target.closest('[data-role-select]') : null;
      if (!select || !e.detail) return;
      this.selectRole(select.getAttribute('data-contact-id'), e.detail.value);
    });
  },

  /**
   * Open the modal for a specific matter
   * @param {string} matterId - The matter to link contacts to
   * @param {{ role?: string, isPrimary?: boolean, onCreateNew?: Function }} [options] - link for one role
   */
  async open(matterId, options = {}) {
    if (!this.modal && !this.init()) {
      console.warn('[ContactSearchModal] lex-modal is not loaded on this page');
      if (typeof options.onCreateNew === 'function') options.onCreateNew();
      return;
    }

    this.currentMatterId = matterId;
    this.selectedRoles = {};
    this.setLinkOptions(options);
    if (this.createButton) this.createButton.hidden = typeof this.onCreateNew !== 'function';
    this.modal.open = true;
    this.isOpen = true;

    // Load roles if not cached
    if (this.roles.length === 0) {
      await this.loadRoles();
    }

    // Clear previous search
    this.searchInput.value = '';
    this.renderEmpty('Type at least 2 characters to search...');

    setTimeout(() => {
      this.searchInput.focus();
    }, 100);
  },

  /**
   * Close the modal
   */
  close() {
    if (!this.modal) return;

    if (this.modal.open) this.modal.open = false;
    this.isOpen = false;
    this.selectedRoles = {};
    this.setLinkOptions({});

    this.searchInput.value = '';
    this.renderEmpty('Type at least 2 characters to search...');
  },

  /**
   * Remember what this opening links for (see open)
   * @param {{ role?: string, isPrimary?: boolean, onCreateNew?: Function }} options
   */
  setLinkOptions(options) {
    const o = options || {};
    this.linkRole = o.role ? String(o.role) : null;
    this.linkPrimary = Boolean(this.linkRole && o.isPrimary);
    this.onCreateNew = typeof o.onCreateNew === 'function' ? o.onCreateNew : null;
  },

  /**
   * The search request: contacts not yet on the matter, or, when linking for
   * one role, not yet linked with that role
   * @param {string} query - Search query
   * @returns {string} API path
   */
  searchPath(query) {
    let path = '/api/v1/contacts/search?q=' + encodeURIComponent(query)
      + '&exclude_matter_id=' + encodeURIComponent(this.currentMatterId) + '&limit=20';
    if (this.linkRole) path += '&exclude_role=' + encodeURIComponent(this.linkRole);
    return path;
  },

  /**
   * The link request body for one contact: its chosen role, primary when this
   * opening links the primary contact of that role
   * @param {string} contactId - Contact UUID
   * @returns {{ contact_id: string, role: string, is_primary?: boolean }}
   */
  linkRequest(contactId) {
    const role = this.selectedRoles[contactId] || this.linkRole || 'client';
    const body = { contact_id: contactId, role };
    if (this.linkPrimary && role === this.linkRole) body.is_primary = true;
    return body;
  },

  /**
   * Load available contact roles from the API
   */
  async loadRoles() {
    try {
      const response = await api.get('/api/v1/contacts/roles');
      this.roles = response.roles || [];
    } catch (error) {
      console.error('Failed to load contact roles:', error);
      // Fallback roles matching backend defaults
      this.roles = [
        { role_key: 'client', role_label: 'Client' },
        { role_key: 'lead', role_label: 'Lead' },
        { role_key: 'contact', role_label: 'Contact' },
        { role_key: 'participant', role_label: 'Participant' },
        { role_key: 'spouse', role_label: 'Spouse' },
        { role_key: 'executor', role_label: 'Executor' },
        { role_key: 'beneficiary', role_label: 'Beneficiary' },
        { role_key: 'witness', role_label: 'Witness' },
        { role_key: 'opposing_party', role_label: 'Opposing Party' },
        { role_key: 'opposing_counsel', role_label: 'Opposing Counsel' },
        { role_key: 'buyer', role_label: 'Buyer' },
        { role_key: 'seller', role_label: 'Seller' },
        { role_key: 'guarantor', role_label: 'Guarantor' },
        { role_key: 'expert', role_label: 'Expert' },
        { role_key: 'other', role_label: 'Other' }
      ];
    }
  },

  /**
   * Perform search via API
   * @param {string} query - Search query
   */
  async performSearch(query) {
    try {
      this.renderLoading();

      const response = await api.get(this.searchPath(query));

      const contacts = response.contacts || [];

      if (contacts.length === 0) {
        this.renderEmpty('No contacts found matching your search');
      } else {
        this.renderResults(contacts, query);
      }
    } catch (error) {
      console.error('Contact search failed:', error);
      this.renderError('Failed to search contacts');
    }
  },

  /**
   * Render search results
   * @param {Array} contacts - Array of contact objects
   * @param {string} query - Search query for highlighting
   */
  renderResults(contacts, query) {
    const html = contacts.map(contact => this.renderContactItem(contact, query)).join('');
    this.resultsContainer.innerHTML = `
      <div class="space-y-3">
        <p class="text-xs text-gray-500 mb-2">${contacts.length} contact${contacts.length !== 1 ? 's' : ''} found</p>
        ${html}
      </div>
    `;
  },

  /**
   * Get the display label for a role key
   * @param {string} roleKey - Role key
   * @returns {string} Human-readable label
   */
  getRoleLabel(roleKey) {
    for (let i = 0; i < this.roles.length; i++) {
      if (this.roles[i].role_key === roleKey) return this.roles[i].role_label;
    }
    // Fallback: capitalize and replace underscores
    return roleKey.charAt(0).toUpperCase() + roleKey.slice(1).split('_').join(' ');
  },

  /**
   * Render a single contact search result with custom role dropdown
   * @param {Object} contact - Contact object
   * @param {string} query - Search query for highlighting
   */
  renderContactItem(contact, query) {
    const displayName = contact.display_name || [contact.first_name, contact.last_name].filter(Boolean).join(' ') || 'Unknown';
    const highlightedName = this.highlightText(displayName, query);
    const highlightedEmail = contact.email ? this.highlightText(contact.email, query) : '';
    const highlightedCompany = contact.company_name ? this.highlightText(contact.company_name, query) : '';

    const escapedContactId = this.escapeAttr(contact.id);

    // Type badge
    const typeLabel = this.getTypeLabel(contact.contact_type);
    const typeBadgeColor = this.getTypeBadgeColor(contact.contact_type);

    // Set default selected role if not already chosen
    if (!this.selectedRoles[contact.id]) {
      this.selectedRoles[contact.id] = this.linkRole || 'client';
    }
    const currentRole = this.selectedRoles[contact.id];
    const currentRoleLabel = this.getRoleLabel(currentRole);

    // Role picker options (lex-select)
    const roleOptions = this.roles.map(r => ({ value: r.role_key, label: r.role_label }));
    if (!roleOptions.some(o => o.value === currentRole)) {
      roleOptions.unshift({ value: currentRole, label: currentRoleLabel });
    }

    return `
      <div class="p-4 border border-gray-200 rounded-lg hover:border-indigo-300 transition-colors" data-contact-id="${escapedContactId}">
        <div class="flex items-start justify-between gap-3">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 mb-1">
              <p class="text-sm font-medium text-gray-900">${highlightedName}</p>
              <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${typeBadgeColor}">
                ${typeLabel}
              </span>
            </div>
            ${contact.title && contact.company_name ? `
              <p class="text-xs text-gray-600">${this.escapeHtml(contact.title)} at ${highlightedCompany}</p>
            ` : contact.company_name ? `
              <p class="text-xs text-gray-600">${highlightedCompany}</p>
            ` : contact.title ? `
              <p class="text-xs text-gray-600">${this.escapeHtml(contact.title)}</p>
            ` : ''}
            ${contact.email ? `
              <p class="text-xs text-indigo-600 mt-1">${highlightedEmail}</p>
            ` : ''}
            ${contact.phone_mobile || contact.phone_work ? `
              <p class="text-xs text-gray-500 mt-0.5">${this.escapeHtml(contact.phone_mobile || contact.phone_work)}</p>
            ` : ''}
          </div>
          <div class="flex flex-col items-end gap-2 flex-shrink-0">
            <lex-select
              class="contact-role-select"
              style="min-width: 10rem"
              data-role-select
              data-contact-id="${escapedContactId}"
              id="role-select-${escapedContactId}"
              size="sm"
              aria-label="Role"
              value="${this.escapeAttr(currentRole)}"
              options="${this.escapeAttr(JSON.stringify(roleOptions))}"
            ></lex-select>
            <button
              type="button"
              data-link-contact="${escapedContactId}"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white text-xs rounded-lg hover:bg-indigo-700 font-medium transition-colors shadow-sm"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"></path>
              </svg>
              Link
            </button>
          </div>
        </div>
      </div>
    `;
  },

  /**
   * Remember the role chosen for a contact (its lex-select fires lex-change)
   * @param {string} contactId - Contact UUID
   * @param {string} roleKey - Role key
   */
  selectRole(contactId, roleKey) {
    if (!contactId || !roleKey) return;
    this.selectedRoles[contactId] = roleKey;
  },

  /**
   * Link a contact to the current matter
   * @param {string} contactId - Contact UUID
   */
  async linkContact(contactId) {
    try {

      // Disable the link button to prevent double-clicks
      const card = document.querySelector('[data-contact-id="' + contactId + '"]');
      const linkBtn = card ? card.querySelector('button[onclick*="linkContact"]') : null;
      if (linkBtn) {
        linkBtn.disabled = true;
        linkBtn.innerHTML = '<svg class="w-3.5 h-3.5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg> Linking...';
        linkBtn.classList.add('opacity-50');
      }

      await api.post('/api/v1/matters/' + this.currentMatterId + '/contacts/link', this.linkRequest(contactId));

      if (typeof Toast !== 'undefined' && Toast.success) {
        Toast.success('Contact linked successfully');
      }

      this.close();

      // Refresh the matter detail to show the new contact
      if (typeof refreshCurrentMatter === 'function') {
        await refreshCurrentMatter();
      }
    } catch (error) {
      console.error('Failed to link contact:', error);

      // Re-enable the button
      const card = document.querySelector('[data-contact-id="' + contactId + '"]');
      const linkBtn = card ? card.querySelector('button[onclick*="linkContact"]') : null;
      if (linkBtn) {
        linkBtn.disabled = false;
        linkBtn.innerHTML = '<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"></path></svg> Link';
        linkBtn.classList.remove('opacity-50');
      }

      const message = (error && error.message) ? error.message : 'Failed to link contact';
      if (typeof Toast !== 'undefined' && Toast.error) {
        Toast.error(message);
      }
    }
  },

  /**
   * Highlight search term in text using string methods (no regex)
   * @param {string} text - Text to highlight in
   * @param {string} query - Search term to highlight
   * @returns {string} HTML with highlighted matches
   */
  highlightText(text, query) {
    if (!query || !text) return this.escapeHtml(text || '');

    // Match against the raw text, then escape each slice, so a query never
    // lands inside an entity such as &quot;.
    const raw = String(text);
    const needle = String(query).toLowerCase();
    const lowerRaw = raw.toLowerCase();

    // Find all occurrences without regex
    let html = '';
    let lastIndex = 0;

    while (lastIndex <= lowerRaw.length) {
      const idx = lowerRaw.indexOf(needle, lastIndex);
      if (idx === -1) break;
      // Text before the match, then the highlighted match (original case)
      html += this.escapeHtml(raw.substring(lastIndex, idx));
      html += '<mark class="bg-yellow-200 font-medium">' + this.escapeHtml(raw.substring(idx, idx + needle.length)) + '</mark>';
      lastIndex = idx + needle.length;
    }

    return html + this.escapeHtml(raw.substring(lastIndex));
  },

  /**
   * Get human-readable contact type label
   * @param {string} contactType - Contact type string
   * @returns {string} Label
   */
  getTypeLabel(contactType) {
    if (!contactType) return 'Other';
    if (contactType.indexOf('participant') !== -1) return 'Participant';
    if (contactType.indexOf('opportunity') !== -1) return 'Opportunity';
    if (contactType.indexOf('lead') !== -1) return 'Lead';
    return 'Other';
  },

  /**
   * Get badge color classes for contact type
   * @param {string} contactType - Contact type string
   * @returns {string} Tailwind classes
   */
  getTypeBadgeColor(contactType) {
    if (!contactType) return 'bg-gray-100 text-gray-700';
    if (contactType.indexOf('participant') !== -1) return 'bg-blue-100 text-blue-700';
    if (contactType.indexOf('opportunity') !== -1) return 'bg-green-100 text-green-700';
    if (contactType.indexOf('lead') !== -1) return 'bg-amber-100 text-amber-700';
    return 'bg-gray-100 text-gray-700';
  },

  /**
   * Render loading state
   */
  renderLoading() {
    this.resultsContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center py-12">
        <div class="animate-spin rounded-full h-10 w-10 border-4 border-indigo-200 border-t-indigo-600 mb-4"></div>
        <p class="text-gray-500 text-sm">Searching contacts...</p>
      </div>
    `;
  },

  /**
   * Render empty state
   * @param {string} message - Message to display
   */
  renderEmpty(message) {
    this.resultsContainer.innerHTML = `
      <p class="text-gray-500 text-sm text-center py-8">${message}</p>
    `;
  },

  /**
   * Render error state
   * @param {string} message - Error message
   */
  renderError(message) {
    this.resultsContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center py-12">
        <svg class="w-12 h-12 text-red-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
        </svg>
        <p class="text-red-600 text-sm font-medium">${message}</p>
      </div>
    `;
  },

  /**
   * Escape HTML entities
   * @param {string} text - Raw text
   * @returns {string} Escaped HTML
   */
  escapeHtml(text) {
    return window.Lex.escapeHtml(text);
  },

  /**
   * Escape a string for use in HTML attributes
   * @param {string} text - Raw text
   * @returns {string} Escaped attribute value
   */
  escapeAttr(text) {
    return window.Lex.escapeHtml(String(text));
  }
};

// Global access
window.ContactSearchModal = ContactSearchModal;
