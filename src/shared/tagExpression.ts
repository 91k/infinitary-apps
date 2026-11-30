/**
 * How often the host reads the tags of a project something waits on, in
 * minutes (docs/task-record.md, "A tag wait"): the task_tagged rule's look
 * and the tag moment's look share it.
 */
export const TAG_LOOK_MINUTES = 5;

/**
 * Why a tag expression cannot be waited on (docs/task-record.md, "A tag
 * wait"): it must compile as a JavaScript regular expression. Undefined for
 * one that does, or none.
 */
export function tagExpressionRefusal(expression: string | undefined): string | undefined {
  if (!expression?.trim()) return undefined;
  try {
    new RegExp(expression);
    return undefined;
  } catch (caught) {
    const why = caught instanceof Error ? caught.message : String(caught);
    // i18n-exempt: a refusal served to the agent that made the wait
    return `The tag expression "${expression}" is not a regular expression: ${why}`;
  }
}
