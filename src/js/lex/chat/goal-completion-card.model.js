/* ==========================================================================
   Goal completion card model (pure, unit tested)

   An agent-mode chat turn ends with the backend's agentic_complete frame.
   Its status is 'completed' only when every requested outcome finished.
   Otherwise it is 'incomplete' and carries the backend's completion ledger
   (LANA-AI contracts/goal-completion.js):
     { status: 'incomplete', items: [{ id, requirement, status, next_action }] }
   with each item completed, awaiting_approval, blocked or remaining.

   This module turns that frame into what the card shows: "Not finished"
   and each item with its status and next action. A finished turn gets no
   card (the answer already says it is done). The backend decides the
   status; the client only labels it.
   ========================================================================== */

(function (global) {
  'use strict';

  var CARD_TYPE = 'goal_completion';
  var STATUS_LABELS = {
    completed: 'Done',
    awaiting_approval: 'Awaiting approval',
    blocked: 'Blocked',
    remaining: 'Not started'
  };

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /**
   * The ledger from an agentic_complete frame, or null when the turn finished
   * or the frame carries no usable ledger.
   */
  function unfinishedLedger(frame) {
    if (!frame || frame.status === 'completed') return null;
    var completion = frame.completion;
    if (!completion || completion.status !== 'incomplete' || !Array.isArray(completion.items)) return null;
    var items = completion.items.filter(function (item) {
      return item && STATUS_LABELS[item.status] && text(item.requirement);
    }).map(function (item) {
      return { id: text(item.id), requirement: text(item.requirement), status: item.status, next_action: text(item.next_action) };
    });
    return items.length ? { status: 'incomplete', items: items } : null;
  }

  /** The card descriptor for LexDynamicCardRenderer, or null. */
  function cardDescriptor(frame) {
    var ledger = unfinishedLedger(frame);
    return ledger ? { card_type: CARD_TYPE, completion: JSON.stringify(ledger) } : null;
  }

  /** What the card shows, from its completion attribute (JSON). */
  function cardView(completionJson) {
    var parsed = null;
    try { parsed = JSON.parse(completionJson || 'null'); } catch (_error) { parsed = null; }
    var ledger = unfinishedLedger({ status: 'incomplete', completion: parsed });
    if (!ledger) return null;
    var open = ledger.items.filter(function (item) { return item.status !== 'completed'; }).length;
    return {
      title: 'Not finished',
      summary: open === 1 ? '1 item still needs attention.' : open + ' items still need attention.',
      items: ledger.items.map(function (item) {
        return {
          requirement: item.requirement,
          status: item.status,
          statusLabel: STATUS_LABELS[item.status],
          nextAction: item.status === 'completed' ? '' : item.next_action
        };
      })
    };
  }

  var api = {
    CARD_TYPE: CARD_TYPE,
    STATUS_LABELS: STATUS_LABELS,
    unfinishedLedger: unfinishedLedger,
    cardDescriptor: cardDescriptor,
    cardView: cardView
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.GoalCompletionCardModel = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
