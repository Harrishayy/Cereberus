export default function Banner({ children, action }) {
  return <div className="banner"><p>{children}</p>{action}</div>;
}
