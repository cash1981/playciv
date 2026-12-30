/** How fast the computer plays in front of the person (issue #512). */

import { COMPUTER_SPEEDS, setComputerSpeed, useComputerSpeed } from '../lib/computerSpeed.js'
import './ComputerMoves.css'

export function ComputerSpeedSelect(): React.JSX.Element {
  const speed = useComputerSpeed()
  return (
    <label className="computer-speed">
      Computer speed
      <select value={speed.id} onChange={(event) => setComputerSpeed(event.target.value)}>
        {COMPUTER_SPEEDS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  )
}
