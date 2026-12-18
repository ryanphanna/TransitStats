# V4 vs live V3 end-stop, and the shown choices (2026-12-17, PLA-662)

## Question

Weekly shadow grading had V4 ahead of V3 on top-1 (72% vs 64% over six weeks). Should V4 replace V3 as the live end-stop predictor?

## Dataset

- One allowlisted rider, texted trips only (`sms`, `sms_fallback`, `mms`), finished and clean: the weekly grading filters in `functions/scripts/weekly-shadow-grade.js`.
- 2026-11-02 to 2026-12-17, seven weekly windows (the six graded weeks plus the current part week). 125 trips, all eligible for V4/V5. Live stored guesses exist on 123.

## Models

- V3 3.6.0. V4 4.6 and V5 5.6.
- Each week is replayed with the model set that was published for that week (`models/<version>/`, 20261102T120117Z through 20261214T202743Z). No model saw the trips it was graded on.

## Method

- Replay: `gradeWindow` from the weekly grading script, now also scoring top 3. All three engines run without the network graph, because the graph can't be rewound.
- Live: the guesses V3 stored on each trip at boarding (`endStopPrediction`, `endStopPredictions`). These were made with the network graph.
- Shown: the choices the boarding reply actually offered (`getShownEndStopChoices`: the habit stop first, then stored guesses with confidence of at least 60, max 3).
- Paired bootstrap, 5,000 resamples, for 95% intervals.

## Results

First guess right:

| | Trips | Right | Rate |
|---|---|---|---|
| V3 replay (no graph) | 125 | 78 | 62% |
| V4 replay | 125 | 85 | 68% |
| V5 replay | 125 | 79 | 63% |
| V3 live (with graph) | 123 | 86 | 70% |

Right stop anywhere in the top 3: V3 replay 90, V4 98, V5 94 (of 125). V3 live 92 of 123.

- V4 minus replayed V3: +5.6 points, 95% interval 0.0 to +11.2 (10 trips only V4 got, 3 only V3 got).
- V4 minus **live** V3: −1.6 points, interval −6.5 to +3.3 (4 vs 6).

The replay understates V3 by about 8 points, because live V3 uses the network graph. That gap is the whole of V4's apparent lead.

Shown choices: 65 of 125 trips (52%) offered the right stop. 51 trips (41%) offered no guess, and no trip offered more than one. A stop's guesses share the confidence between them, so at most one can clear 60. The right stop was in V3's stored top 3 but hidden on 27 trips.

Same trips, the right stop offered under other display rules (habit stop first in all of them):

| Rule | Right stop offered | No guess | Average choices |
|---|---|---|---|
| Now: confidence ≥ 60 | 65 (52%) | 51 | 0.6 |
| ≥ 30 | 82 (66%) | 11 | 0.9 |
| ≥ 10 | 87 (70%) | 2 | 1.1 |
| Any confidence, max 2 | 90 (72%) | 2 | 1.5 |
| Any confidence, max 3 | 92 (74%) | 2 | 1.8 |

The habit stop was offered on 42 trips and was right on 39.

## Limitations

- One rider and 125 trips, so the intervals are wide.
- The V4 replay has no network graph. Live V4 would have one through the end-stop context, which could help it. That effect isn't measured.
- The display rules are simulated on stored guesses. Whether more choices make the reply worse to read isn't measured.

## Decision

- Don't promote V4. It doesn't beat live V3.
- The bigger gain is in what the reply shows. Changing the confidence cutoff is a product decision for Ryan (PLA-662).
- Weekly grading now records top 3 as well as top 1, and the replay numbers in `mlShadowGrades` should be read as V3 without the network graph.

## Next test

- Re-run once V4/V5 can use the network graph in replay, or once live V3 is graded in the same table.
