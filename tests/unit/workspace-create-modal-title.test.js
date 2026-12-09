'use strict';

// The create form's title and save button name what is being made: a matter
// or a workspace, following the type the person picks. It used to say
// "Create Workspace" over a "Save Matter" button whatever was picked.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');
const js = fs.readFileSync(path.join(SRC, 'js/workspace.js'), 'utf8');
const html = fs.readFileSync(path.join(SRC, 'workspaces.html'), 'utf8');

describe('create matter or workspace form', () => {
  test('the title and button follow the picked type while creating', () => {
    const fn = js.slice(js.indexOf('function updateWorkspaceSelectorVisibility'), js.indexOf("// Matter type is chosen by clicking a panel"));
    expect(fn).toContain("isMatter ? 'New matter' : 'New workspace'");
    expect(fn).toContain("isMatter ? 'Save matter' : 'Save workspace'");
    expect(fn).toContain("if (!document.getElementById('matterId').value)");
  });

  test('editing says Save changes and nothing hardcodes the old title', () => {
    expect(js).toContain("editSaveBtn.label = 'Save changes'");
    expect(js).not.toContain("'Create Workspace'");
    expect(html).not.toContain('Save Matter</lex-btn>');
  });

  test('a new matter asks for its client; a workspace does not', () => {
    expect(html).toMatch(/<div id="clientNameField" class="hidden">\s*<lex-input id="clientName"/);
    expect(js).toContain("document.getElementById('clientNameField').classList.remove('hidden');");
    expect(js).toContain("document.getElementById('clientNameField').classList.add('hidden');");
  });
});
