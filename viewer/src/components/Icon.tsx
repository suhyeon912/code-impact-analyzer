import {
  ArrowDown, ArrowLeftRight, ArrowRight, ArrowUp, Calculator, ChartLine, ChartScatter, Check, ChevronDown, ChevronLeft,
  ChevronRight, ChevronUp, Circle, CircleAlert, CircleCheck, CircleDot, CircleHelp, CirclePlus, CircleX, ClipboardCheck, Clock,
  CloudOff, Code, Copy, EllipsisVertical, ExternalLink, Eye, FileDiff, FileText, FileUp, FilterX, FlaskConical, Focus, Folder,
  FolderPlus, FolderX, Gauge, History, Hourglass, House, Info, LayoutDashboard, Blocks, Link, Maximize, Minus, Plus, List, ListChecks,
  ListFilter, Mouse, Network, NotepadText, OctagonAlert, PanelLeftClose, PanelTop, Play, Pointer, RefreshCw, RotateCcw, RotateCw,
  Route, Scissors, Search, SlidersHorizontal, Star, Trash2, TrendingUp, X,
  type LucideIcon,
} from 'lucide-react';

/**
 * 아이콘 : Lucide (선 2 · 둥근 끝). 화면 코드는 예전처럼 이름(name)만 넘기고, 이름 → 아이콘 대응은 이 표 한 곳에서 정한다.
 * 같은 기능은 모든 화면에서 같은 아이콘 (예 : 데이터 결합 = Link, 되돌리기 = RotateCcw, 파일 = FileText).
 * 크기는 CSS 의 font-size (1em) · 색은 currentColor 를 따른다. 의미는 옆 글자가 전달하므로 화면 낭독기에는 숨긴다.
 * 이름은 예전 Material Symbols 이름을 그대로 쓴다 (화면 코드 · 시안 문서와 맞추기 위해).
 */
const ICONS: Record<string, LucideIcon> = {
  // 이동 · 전역 메뉴 · 탭
  home: House, space_dashboard: LayoutDashboard, add_circle: CirclePlus, history: History, insights: ChartLine,
  summarize: NotepadText, account_tree: Network, difference: FileDiff, fact_check: ClipboardCheck,
  // 요약 카드 · 제목
  speed: Gauge, widgets: Blocks, code: Code, description: FileText, list: List, route: Route, trending_up: TrendingUp,
  linear_scale: ChartScatter, schedule: Clock, checklist: ListChecks, replay: RotateCw,
  // 데이터 결합 (카드 · 꼬리표 · 그래프 경로 모두 같은 아이콘)
  dataset_linked: Link, link: Link, sync_alt: Link,
  // 방향 · 펼침
  arrow_forward: ArrowRight, arrow_upward: ArrowUp, arrow_downward: ArrowDown, north: ArrowUp, south: ArrowDown,
  compare_arrows: ArrowLeftRight, expand_more: ChevronDown, expand_less: ChevronUp, chevron_left: ChevronLeft, chevron_right: ChevronRight,
  // 조작
  search: Search, filter_list: ListFilter, filter_alt_off: FilterX, tune: SlidersHorizontal, calculate: Calculator,
  restart_alt: RotateCcw, refresh: RefreshCw, close: X, check: Check, delete: Trash2, content_copy: Copy, content_cut: Scissors,
  open_in_new: ExternalLink, upload_file: FileUp, play_arrow: Play, more_vert: EllipsisVertical, left_panel_close: PanelLeftClose,
  zoom_in: Plus, zoom_out: Minus, fit_screen: Maximize,
  center_focus_strong: Focus, visibility: Eye, touch_app: Pointer, mouse: Mouse, tab: PanelTop,
  // 저장소 · 폴더
  // 저장소 = Folder (열린 폴더 이름도 같은 아이콘)
  folder: Folder, folder_open: Folder, create_new_folder: FolderPlus, folder_delete: FolderX, science: FlaskConical,
  // 상태 · 알림 (색은 각 자리의 의미 색을 그대로)
  info: Info, help: CircleHelp, error: CircleAlert, report: OctagonAlert, cloud_off: CloudOff, hourglass_top: Hourglass,
  check_circle: CircleCheck, cancel: CircleX, radio_button_checked: CircleDot, radio_button_unchecked: Circle,
  // 변경 노드 표시 (채운 별)
  star: Star,
};

/** 채워 그리는 아이콘 (선만으로는 작은 크기에서 표시가 약한 것) */
const FILLED = new Set(['star']);

const warned = new Set<string>();

export function Icon({ name, className }: { name: string; className?: string }) {
  const C = ICONS[name];
  if (!C) {
    if (!warned.has(name)) { warned.add(name); console.warn(`[Icon] 대응표에 없는 아이콘 : ${name}`); }
    return <span className={`icon ${className ?? ''}`} aria-hidden="true" />;
  }
  return (
    <C className={`icon ${className ?? ''}`} aria-hidden="true" focusable="false" size="1em" strokeWidth={2}
       fill={FILLED.has(name) ? 'currentColor' : 'none'} />
  );
}
