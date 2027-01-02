# Use a local file to choose an agent template

Open the agent builder and choose the file option. Select a Markdown or JSON file up to 1 MB. You can also focus the file button and press Enter.

Your file stays on this device. LANA suggests a template and tools. Review the name, purpose and settings before sending them. File instructions will not run.

The builder uses the file locally to find a starting point from your available templates. The name and purpose come from that template unless you edit them. Check the proposed tools, visibility, schedule and any first task. The selected template and tools can reveal what the file was about. Any text you type or paste into the form can be sent to your installation when you create the agent. Keep passwords and private file contents out of those fields.

## When you return from the tool picker

The tab keeps a temporary draft of your settings, selected tool names and edits. The builder excludes the file name, original tool hints and source text from this draft. It checks that the template is still available when you return. If the file cannot be read or the template is unavailable, choose a starting point again. Older file imports must be started again. Ordinary template drafts can still be used. The change cannot recall text sent by earlier versions.

## Check instructions separately

On a supported direct HTTPS installation, administrators can select
**Check research instructions** in the Agent Studio catalog. Opening the
dialog checks server availability and access. No file or builder settings
carry over. Type your own text or choose **Use overview starter**.

Send only these instructions to your LANA server for a format check. Leave out client details and secrets. This does not save or run an agent.

Review any typed or pasted text for secrets before choosing **Check instructions**.
Only that button sends the text. Enter adds a new line. Use nonblank text up
to 8,192 UTF-8 bytes. Special characters may expand in transit, so the full
request must also fit in 16,384 bytes. NUL and invalid Unicode are rejected.

A successful check confirms the format. The instructions remain untrusted
and need separate review. Editing clears the result. Closing clears your
text. If access or the server changes, reopen the dialog and start again.
Older servers and local engine connections cannot check instructions.

## Release and rollback

Ship the builder, tool picker, shared draft helper and page together. To roll back, close any import in progress and use ordinary templates only until the fixed client is restored. Older clients may copy file text into form fields and tab storage. Review any recovered draft before sending it. No server change or data migration is needed.
