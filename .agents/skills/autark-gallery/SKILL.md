---
name: autark-gallery
description: Plan coverage, create or revise an Autark Gallery example, or review a lesson and its copyable code. Use for Gallery IDs, API in focus, and Minimal runnable example requests in Autark.
---

# Autark Gallery

Teach one public operation through a real urban analysis. Work from the current
checkout and [Gallery decisions](../../../MEMORY.md#gallery). Resolve paths in
backticks from the repository root.

## Choose the scope

- **Plan** when asked for ideas or coverage. Compare the relevant package exports
  and tests with the catalog and actual focus excerpts. Group by what a reader
  can do. Rank gaps by the distinct behavior they add. Give a short title, API,
  dataset and visible outcome for each recommendation. Stop at the proposal.
- **Review** when asked what is wrong. Inspect the live page, focus and runnable
  program separately. Use the [focused check](references/repository-map.md#exercise-the-displayed-code)
  and compare the [teaching goals](references/teaching-code.md). Verify claims
  about data or results against the implementation and source. Report
  evidence, reader impact and the smallest correction in severity order. Call
  out what already works. Leave edits and review status to an explicit request.
- **Create or revise** when asked to implement. Follow the steps below for the
  requested examples and surfaces only. Preserve other lessons, including any
  legacy examples with toy data. Keep proposals in chat unless asked to save one.

## Build and verify a lesson

1. **Pick the lesson.** Complete “After this example, I can ___ using ___.”
   Verify that call against the package's public exports, a test and a real
   consumer. Compare the closest existing example. Identify the new behavior
   or explain why a revision of the existing lesson fits better.
2. **Choose the evidence.** Follow [data selection](references/data-selection.md).
   Identify a real source, the units and an independently checkable result.
   Never invent observations. If the data cannot demonstrate the operation,
   change the dataset or the proposed example.
3. **Design both excerpts.** Follow [teaching code](references/teaching-code.md).
   Draft the fundamental call first. Make the runnable program demonstrate its
   effect in isolation. Check that both teach the same operation as the live page.
4. **Build the experience.** Use [visual design](references/visual-design.md)
   for the title, subtitle, interaction and panels. For UI, find an existing
   analysis and add one control or interaction while preserving the original.
5. **Wire and test.** Follow the [repository map](references/repository-map.md)
   for the owning files, module exceptions and focused check. Add a behavioral
   test for the result identified in step 2. Exercise both the page and the
   copied code. Check each changed variant, including switching back.
6. **Report the result.** Give the ID, lesson, checks run and any limitations.
   Distinguish technical validation from user review. Mark an example Done
   only when requested and reconcile the inventory totals then.
