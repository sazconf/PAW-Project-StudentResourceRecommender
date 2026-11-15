# Resource Discovery Evaluation

## Dataset design

The evaluation uses 13 realistic learning queries covering beginner,
intermediate, and advanced requests; subject- and technology-specific requests;
prerequisite-aware requests; broad and ambiguous requests; and one query for
which the controlled catalogue has no matching resource.

The fixtures contain the ten resource records represented by the project's
seed catalogue. They are copied into an evaluation-only JSON file, with
approved metadata added only where the ranking tests need it. The runner never
writes to PostgreSQL and never calls Gemini: each case supplies a controlled
interpreted intent to the existing discovery service.

Expected relevant and unexpected resource IDs are annotations for this small
fixture set. They are not claims about the quality of the production
catalogue.

## Method and metrics

Each query is passed through `discoverResources()` with deterministic
interpretation and fixture retrieval. The runner reports the top five results,
their relevance scores, and the existing deterministic recommendation reasons.

- **Precision@5** = relevant results in the first five divided by five,
  averaged across queries with expected relevant resources.
- **Recall@5** = relevant results in the first five divided by all expected
  relevant resources.
- **MRR** = the mean reciprocal rank of the first expected relevant result,
  calculated across queries with expected relevant resources.
- **Query coverage** = the proportion of queries with expected relevant
  resources that return at least one expected resource in the first five.
- **No-result accuracy** = correct empty/non-empty behavior for explicitly
  marked no-result queries.
- **Unexpected-result rate** = the proportion of all cases where an annotated
  unexpected resource appears in the first five.

These metrics measure this controlled dataset only. The catalogue is small,
the labels are manually authored, and the results do not represent
real-world recommendation quality.

Run the evaluation with:

```text
npm run evaluate:resource-discovery
```

## Baseline

Before the Stage 5 ranking change, the runner measured:

| Metric | Baseline |
| --- | ---: |
| Precision@5 | 21.7% |
| Recall@5 | 100.0% |
| MRR | 100.0% |
| Query coverage | 100.0% |
| No-result accuracy | 0.0% |
| Unexpected-result rate | 53.8% |

The baseline frequently returned resources that only received difficulty or
prerequisite points, even when their subject and content did not match. It
also returned a web resource for the no-match quantum astrophysics query.

## Change and final results

The ranking now:

1. Requires meaningful catalogue-content overlap before a result can pass the
   relevance threshold.
2. Ignores generic matching tokens such as `data`, `equations`, `learn`, and
   `build` when calculating content overlap, preventing incidental matches.
3. Preserves broad subject-only searches when their terms do not add a
   narrower topic requirement.
4. Retains approved-metadata restrictions and the existing beginner/advanced
   ordering behavior.

Final results:

| Metric | Final |
| --- | ---: |
| Precision@5 | 21.7% |
| Recall@5 | 100.0% |
| MRR | 100.0% |
| Query coverage | 100.0% |
| No-result accuracy | 100.0% |
| Unexpected-result rate | 15.4% |

The unchanged precision, recall, MRR, and coverage are expected because the
relevant resources were already ranked first. The meaningful improvements are
the removal of false positives from empty or narrowly specified searches and
the correct empty response for the no-match query.

## Limitations and future improvements

The evaluation has only ten catalogue fixtures and manually labelled
expectations. It does not measure live Gemini interpretation quality,
catalogue-scale PostgreSQL retrieval, user satisfaction, or long-term
recommendation outcomes. Future work could expand the labelled catalogue,
add graded relevance labels, and evaluate query interpretation with recorded
Gemini fixtures across more vocabulary and prerequisite combinations.
