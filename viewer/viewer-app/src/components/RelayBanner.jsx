import Banner from './Banner.jsx';
import { retryNow, useRelay } from '../data/relay.js';
import { timeOfDay } from '../model/wording.js';

export default function RelayBanner() {
  const { connected, tried, lostAt, everConnected } = useRelay();
  if (connected || !tried) return null;
  return (
    <Banner action={<button type="button" className="button" onClick={retryNow}>Try now</button>}>
      <strong>{everConnected ? `Lost connection to the relay at ${timeOfDay(lostAt)}.` : "Can't reach the relay."}</strong>
      {' '}Trying again every 3 seconds. Anything the agent does meanwhile will be missing here.
    </Banner>
  );
}
