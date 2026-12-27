# gridlock

A Rush Hour solver that never searches for a solution. It asks [Blood](https://blood-lang.org)'s
model checker to prove the claim "the red car never escapes". The checker walks every reachable
position breadth-first, so when the claim is false, its shortest counterexample is the shortest
solution. When the claim holds, the verdict is a proof that the puzzle has none. It runs as a
command-line tool and, compiled to WebAssembly, as a browser game: drag the cars, then press
Prove it and watch the counterexample play out.

![The browser game playing the 51-move counterexample to the hardest 6x6 puzzle](docs/screenshot.png)

```sh
blood build -o gridlock
./gridlock decks/classic.txt              # solve a deck: one 36-cell board per line, then its name
./gridlock --play decks/classic.txt       # animate each solution in the terminal
./gridlock --svg strip.svg decks/classic.txt
./gridlock --forge 4000 --seed 7 > hard.txt && ./gridlock --play hard.txt
blood test                                # model, property, effect and parallel tests
sh web/build.sh                           # rebuild the browser module and its single-file page
python3 -m http.server 8000 --directory web
```

Boards use [Michael Fogleman's notation](https://www.michaelfogleman.com/rush/): 36 cells row by
row, `o` or `.` for empty, `x` for a wall, and one letter per vehicle with `A` the red car. The
hardest puzzle in his database of every 6x6 position, `GBBoLoGHIoLMGHIAAMCCCKoMooJKDDEEJFFo`, comes
back in 51 moves after 3,202 positions, in about 3 ms natively and 4 ms in the browser. `--svg`
draws that solution as a film strip:

![The 51-move solution as a film strip](docs/hardest.svg)

## Where each Blood feature shows up

| Feature | File | What it does here |
| --- | --- | --- |
| Model checking (`pkg/verify`) | `solve.blood` | `Escape` states the puzzle as `init`, `actions`, `step` and a false invariant; `try_explore` returns the proof or the counterexample |
| Refinement types | `board.blood` | `Lane = u8 where self < 6` and `Span = u8 where self >= 2 && self <= 3`; the parser builds them with `.check` |
| Typed effects | `deck.blood` | `load_deck` needs `Fs`, `report` needs `Clock`, `solve_deck` needs `Tasks`; tests provide `MemFs`, `Clock.Fixed` and `Tasks.Deterministic` |
| Structured parallelism | `deck.blood`, `forge.blood` | `par_map` solves a deck, or forges 4,000 boards in 0.37 s on 4 threads |
| Property tests that shrink | `forge_tests.blood` | random boards from `std.Tape`; a planted off-by-one shrinks from a 5-vehicle board to a 2-vehicle one |
| Compile-time derives | `deck.blood`, `main.blood` | `@derive(std.Json)` writes the report encoder, `@derive(cli.Command)` the argument parser and `--help` |
| WebAssembly | `web.blood` | `@export` functions build into a 61 KB module with no imports; the page only draws what they answer |
| Ownership | everywhere | no garbage collector and no lifetime annotations; the checker refused one borrow of a temporary in `parse_deck` until it got its own `let` |
