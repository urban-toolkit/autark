---
name: autark-gallery
description: Plan coverage, create or revise an Autark Gallery example, or review a lesson and its copyable code. Use for Gallery IDs, API in focus, and Minimal runnable example requests in Autark.
---

# Autark Gallery

Teach one public operation through a real urban question. Before choosing
controls, describe what the reader can discover, which action reveals it
and what visible evidence would support the answer. For a workflow such as
saving a region, identify the task the reader can complete and verify.

Work from the current checkout and [Gallery decisions](../../../MEMORY.md#gallery).
Resolve paths in backticks from the repository root.

## Choose the scope

- **Plan** when asked for ideas or coverage. Compare the relevant package exports
  and tests with the catalog and actual focus excerpts. Group by what a reader
  can do. Rank gaps by the distinct behavior they add. Give a short title,
  question, API, dataset and visible outcome. Stop at the proposal.
- **Review** when asked for a report or assessment. Explain the current task
  and what a reader actually learns from the first action. Inspect the
  [live page](references/visual-design.md), [focus and runnable program](references/teaching-code.md)
  separately. Use the [focused check](references/repository-map.md#exercise-the-displayed-code).
  Verify claims against the [data](references/data-selection.md) and code.
  Report what works, then prioritize gaps by evidence and reader impact.
  If the analysis is weak, recommend a specific comparison grounded in the
  source data and describe how to verify it. Stop at the recommendation
  unless the user also requested changes.
- **Create or revise** when asked to implement. Follow the steps below for the
  requested examples and surfaces only. For a refinement, preserve the
  approved question, operation and interactions unless the request changes
  them. Leave other lessons intact. Keep proposals in chat unless asked to
  save one.

## Build and verify a lesson

1. **Pick the lesson.** Complete “After this example, I can ___ using ___.”
   Verify that call against the package's public exports, a test and a real
   consumer. Compare the closest existing example. Identify the new behavior
   or explain why a revision of the existing lesson fits better.
2. **Choose the evidence.** Follow [data selection](references/data-selection.md).
   Find real observations, their units and an independently checkable result.
   If the only outcome is a count or a list, ask what decision it supports.
   Change the question or dataset if the action reveals nothing useful.
3. **Design both excerpts.** Follow [teaching code](references/teaching-code.md).
   Draft the fundamental call first. Make the runnable program demonstrate its
   effect in isolation. Check that both teach the same operation as the live page.
4. **Build the experience.** Use [visual design](references/visual-design.md)
   for the title, subtitle, interaction and panels. For UI, find an existing
   analysis and add one control or interaction while preserving the original.
5. **Wire and test.** Follow the [repository map](references/repository-map.md)
   for the owning files, module exceptions and focused check. Add a behavioral
   test for the result identified in step 2 and what must stay unchanged.
   Exercise both the page and the copied code. Check each changed variant,
   including switching back.
6. **Report the result.** Give the ID, lesson, checks run and any limitations.
   Distinguish technical validation from user review. Mark an example Done
   only when requested and reconcile the inventory totals then.
