import { Link } from 'react-router';
import { useTitle } from '../hooks.js';

export default function NotFound({ title = 'Page not found', children = 'Check the address, or start from a new run.' }) {
  useTitle(title);
  return (
    <div className="message">
      <h1 className="title">{title}</h1>
      <p className="muted">{children}</p>
      <Link to="/new" className="button">New run</Link>
    </div>
  );
}
