import 'material-symbols/rounded.css';

/**
 * Material Symbols Rounded 아이콘. 글꼴을 npm 패키지로 함께 묶어 인터넷 없이도 보이게 한다.
 * 의미는 옆의 글자가 전달하므로 화면 낭독기에는 숨긴다.
 */
export function Icon({ name, className }: { name: string; className?: string }) {
  return <span className={`material-symbols-rounded icon ${className ?? ''}`} aria-hidden="true">{name}</span>;
}
