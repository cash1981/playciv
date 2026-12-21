# oracle-battlehand

Delete this brief and its claim in the branch's last commit.

- The Oracle shows its owner the opponent's unplaced units in every battle the owner fights, barbarians included, as
  unit cards above the arena (`oracleBattlehand`, `oracleBarbarians`).
- End battle takes the units it names in the log out of each battlehand and turns them face up in the hand; Undo of End
  battle gives the battlehand back (`EndedBattle.emptiedBattlehands`).
- Done when: engine, web and server tests, typecheck and build pass; decisions.md ("Wonder effects", End battle bullet) is current.
