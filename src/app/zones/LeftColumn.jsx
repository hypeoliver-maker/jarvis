import Zone11Commodities from './Zone11Commodities.jsx'
import Zone6Side from './Zone6Side.jsx'

// The left column: the portfolio panel (which hugs its rows) with the commodities panel taking whatever height is left,
// so a short account list leaves no empty space - the space goes to something useful instead.
export default function LeftColumn({ className = '' }) {
  return (
    <div className={`flex min-h-0 flex-col gap-3 ${className}`}>
      <Zone6Side />
      <Zone11Commodities className="min-h-[14rem] flex-1 lg:min-h-[8rem]" />
    </div>
  )
}
