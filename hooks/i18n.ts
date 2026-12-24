// Every string the pane and the row above the chat box show, in English (the default) and
// Korean. The `language` option in the plugin's settings picks one.
import type { ChartWords } from './charts'
import type { Span } from './tree'

export type Lang = 'en' | 'ko'

export const toLang = (value: unknown): Lang => (value === 'ko' ? 'ko' : 'en')

/** 1155 as 1,155 */
const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

const enChart: ChartWords = {
  months: EN_MONTHS,
  weekdays: EN_WEEKDAYS,
  less: 'Less',
  more: 'More',
  day: ({ month, date, weekday }) => `${EN_WEEKDAYS[weekday]}, ${EN_MONTHS[month]} ${date}`,
  dayCommits: (day, count) => `${day} · ${count === 0 ? 'no commits' : plural(count, 'commit')}`,
  busiest: (day, count) => `Busiest ${day} · ${count}`,
}

const koChart: ChartWords = {
  months: Array.from({ length: 12 }, (_, i) => `${i + 1}월`),
  weekdays: KO_WEEKDAYS,
  less: '적음',
  more: '많음',
  day: ({ month, date, weekday }) => `${month + 1}월 ${date}일 (${KO_WEEKDAYS[weekday]})`,
  dayCommits: (day, count) => `${day} · ${count === 0 ? '커밋 없음' : `커밋 ${count}개`}`,
  busiest: (day, count) => `가장 많은 날 ${day} · ${count}개`,
}

const en = {
  chart: enChart,

  title: 'Git Workspace',
  commandDescription: 'Open the Git Workspace pane (give a folder path to scan that folder)',
  commandOpened: (root: string) => `Opened the Git Workspace pane. Scanning: ${root}`,

  // ages: short in a column, long in a sentence
  short: ({ value, unit }: Span) => (value === 0 ? 'now' : `${value}${{ m: 'm', h: 'h', d: 'd', w: 'w', mo: 'mo', y: 'y' }[unit]}`),
  ago: ({ value, unit }: Span) =>
    value === 0 ? 'just now' : `${{ m: `${value} min`, h: `${value} h`, d: plural(value, 'day'), w: plural(value, 'week'), mo: plural(value, 'month'), y: plural(value, 'year') }[unit]} ago`,

  // a repository's state
  skippedUnchecked: "Skipped change status: couldn't read the repository's config",
  skippedFilters: (count: number) => `Skipped change status: the repository sets its own filter ${count === 1 ? 'driver' : `drivers (${count})`}`,
  statusFailed: 'git status failed',
  networkGitdir: 'Skipped: its git folder is on a network path',
  noCommits: 'No commits yet',
  folderMissing: (root: string) => `Folder not found: ${root}`,
  branch: 'Branch',
  noChanges: 'No changes',
  conflicts: (n: number) => plural(n, 'conflict'),
  upToDate: 'Up to date',
  toPush: (n: number) => `${n} to push`,
  toPull: (n: number) => `${n} to pull`,
  notPublished: 'Not published',
  detached: 'Detached',
  hintNotPublished: 'This branch has no upstream yet',
  hintDetached: 'Not on a branch, so new commits are easy to lose',
  hintDiverged: 'Pull before you push',
  fetched: (age: string) => `fetched ${age}`,
  neverFetched: 'never fetched',
  stashes: (n: number) => plural(n, 'stash', 'stashes'),
  kind: { repo: '', worktree: 'worktree', submodule: 'submodule' },

  // header and summary
  computing: 'Looking for repositories…',
  thisFolder: 'this folder',
  sessionFolder: 'session folder',
  refresh: 'Refresh',
  changedOnly: 'Changed only',
  menu: 'Settings',
  closeMenu: 'Close settings',
  updated: (time: string) => `Updated ${time}`,
  repos: (n: number) => plural(n, 'repository', 'repositories'),
  changed: (n: number) => `${n} changed`,
  unsynced: (n: number) => `${n} to sync`,
  clean: (n: number) => `${n} clean`,
  unread: (n: number) => `${n} not read`,
  meterAlt: (changed: number, unsynced: number, clean: number, unread: number) =>
    `${changed} changed, ${unsynced} to sync, ${clean} clean${unread > 0 ? `, ${unread} not read` : ''}`,
  truncated: (n: number) => `Stopped after ${n} folders. Lower the depth or scan a subfolder.`,

  // sections
  sectionActivity: 'Activity',
  sectionChanges: 'Changes',
  sectionCommits: 'Commits',
  sectionIncoming: 'To pull',
  activityTotal: (n: number, weeks: number, isCapped: boolean) => `${num(n)}${isCapped ? '+' : ''} ${n === 1 ? 'commit' : 'commits'} in ${weeks >= 52 ? 'a year' : `${weeks} weeks`}`,
  noActivity: (weeks: number) => `No commits in the last ${weeks >= 52 ? 'year' : `${weeks} weeks`}`,
  sparkAlt: (n: number, weeks: number) => `${plural(n, 'commit')} in the last ${weeks} weeks`,
  files: (n: number) => plural(n, 'file'),
  commits: (n: number) => plural(n, 'commit'),
  newFile: 'new',
  moreFiles: (n: number) => `${n} more`,
  notPushedYet: 'not pushed yet',
  loading: 'Reading…',
  copyHash: (hash: string) => `Copy hash ${hash}`,
  copyFile: (path: string) => `Copy path ${path}`,
  copied: (text: string) => `Copied ${text}`,
  setRoot: 'Scan here',
  copy: 'Copy path',

  // empty states
  noRepos: (depth: number) => `No git repositories within ${depth} ${depth === 1 ? 'level' : 'levels'}.`,
  noChangedRepos: 'Nothing changed. Every repository is clean and in sync.',
  moreRows: (n: number) => `${n} more not shown. Fold folders, show only what changed, or scan a smaller folder.`,
  hiddenClean: (n: number) => `${n} clean ${n === 1 ? 'repository' : 'repositories'} hidden`,

  // git missing or old
  gitMissingTitle: "git wasn't found",
  gitMissingBody: 'Showing where repositories are, without their status. Install git, add it to PATH, then check again.',
  gitOldTitle: (version: string, min: string) => `git ${version} is too old (${min} or newer needed)`,
  gitOldBody: 'Showing branches without changed files. Update git, then check again.',
  gitDownload: 'Download git (git-scm.com)',
  checkAgain: 'Check again',
  gitVersion: (version: string) => (version ? `git ${version}` : 'git not found'),

  // settings
  settingFolder: 'Folder to scan',
  rootPlaceholder: 'Folder path (e.g. D:\\projects or ~/code)',
  apply: 'Apply',
  rootCommandHint: '/git-workspace <folder path>',
  sessionFolderButton: 'Session folder',
  parentFolderButton: 'Parent folder',
  settingRecent: 'Recent folders',
  settingDepth: 'Scan depth',
  settingRows: 'Rows',
  expandAll: 'Expand all',
  collapseAll: 'Collapse all',
  settingBand: 'Row above the chat box',
  on: 'On',
  off: 'Off',
  settingLegend: 'Symbols',
  legendSign: { '+': 'staged', '~': 'modified', '?': 'new', '!': 'conflict', '↑': 'to push', '↓': 'to pull', '✓': 'clean', '⚠': 'status skipped' },
  legendIcon: { repo: 'repo', folder: 'folder', worktree: 'worktree', submodule: 'submodule' },

  // the row above the chat box
  band: {
    open: 'Open Git Workspace',
    details: 'Details',
    clean: 'No changes',
    unread: 'Changes not read',
    resolve: 'Resolve…',
    commit: 'Commit…',
    push: 'Push…',
    pull: 'Pull…',
    // what a button writes into the chat box; nothing is sent
    // `where` is a folder's path in backticks, or '' when there is one repository
    ask: {
      resolve: (where: string) => `Resolve the merge conflicts${where ? ` in ${where}` : ''}, and ask me about any that aren't clear.`,
      commit: (where: string) => `Commit the current changes${where ? ` in ${where}` : ''} with a clear message.`,
      push: (where: string) => `Push the unpushed commits${where ? ` in ${where}` : ''}.`,
      pull: (where: string) => `Pull the new commits${where ? ` in ${where}` : ''} and tell me what changed.`,
    },
    hide: 'Hide this row',
    hideShort: 'Hide',
    hidden: 'Hidden. Settings in the Git Workspace pane brings it back.',
    noChatBox: "The chat box can't take text right now",
    stripAlt: (n: number, days: number) => `${plural(n, 'commit')} in the last ${days} days`,
  },
}

export type Strings = typeof en

const ko: Strings = {
  chart: koChart,

  title: 'Git 워크스페이스',
  commandDescription: 'Git 워크스페이스 패널 열기 (인자로 폴더 경로를 주면 그 폴더를 스캔)',
  commandOpened: root => `Git 워크스페이스 패널을 열었습니다. 스캔 루트: ${root}`,

  short: ({ value, unit }) => (value === 0 ? '방금' : `${value}${{ m: '분', h: '시간', d: '일', w: '주', mo: '개월', y: '년' }[unit]}`),
  ago: ({ value, unit }) => (value === 0 ? '방금' : `${value}${{ m: '분', h: '시간', d: '일', w: '주', mo: '개월', y: '년' }[unit]} 전`),

  skippedUnchecked: '저장소 설정을 확인하지 못해 변경 상태를 건너뜀',
  skippedFilters: count => `저장소가 직접 정한 filter 드라이버 ${count}개 때문에 변경 상태를 건너뜀`,
  statusFailed: 'git status 실패',
  networkGitdir: '건너뜀: git 폴더가 네트워크 경로에 있음',
  noCommits: '아직 커밋 없음',
  folderMissing: root => `폴더가 없습니다: ${root}`,
  branch: '브랜치',
  noChanges: '변경 없음',
  conflicts: n => `충돌 ${n}`,
  upToDate: '최신 상태',
  toPush: n => `보낼 커밋 ${n}`,
  toPull: n => `받을 커밋 ${n}`,
  notPublished: '원격에 없음',
  detached: '브랜치 아님',
  hintNotPublished: '아직 upstream이 없는 브랜치입니다',
  hintDetached: '브랜치 위가 아니라서 새 커밋을 잃기 쉽습니다',
  hintDiverged: 'push 전에 pull이 필요합니다',
  fetched: age => `fetch ${age}`,
  neverFetched: 'fetch 기록 없음',
  stashes: n => `stash ${n}개`,
  kind: { repo: '', worktree: '워크트리', submodule: '서브모듈' },

  computing: '저장소를 찾는 중…',
  thisFolder: '이 폴더',
  sessionFolder: '세션 폴더',
  refresh: '새로고침',
  changedOnly: '변경된 것만',
  menu: '설정',
  closeMenu: '설정 닫기',
  updated: time => `${time} 갱신`,
  repos: n => `저장소 ${n}개`,
  changed: n => `변경 ${n}`,
  unsynced: n => `동기화 ${n}`,
  clean: n => `깨끗함 ${n}`,
  unread: n => `확인 못 함 ${n}`,
  meterAlt: (changed, unsynced, clean, unread) => `변경 ${changed}, 동기화 필요 ${unsynced}, 깨끗함 ${clean}${unread > 0 ? `, 확인 못 함 ${unread}` : ''}`,
  truncated: n => `폴더가 많아 ${n}개까지만 살펴봤습니다. 깊이를 줄이거나 하위 폴더를 루트로 지정하세요.`,

  sectionActivity: '활동',
  sectionChanges: '변경 파일',
  sectionCommits: '커밋',
  sectionIncoming: '받을 커밋',
  activityTotal: (n, weeks, isCapped) => `${weeks >= 52 ? '1년' : `${weeks}주`} 동안 커밋 ${num(n)}${isCapped ? '+' : ''}개`,
  noActivity: weeks => `최근 ${weeks >= 52 ? '1년' : `${weeks}주`} 동안 커밋이 없습니다`,
  sparkAlt: (n, weeks) => `최근 ${weeks}주 동안 커밋 ${num(n)}개`,
  files: n => `파일 ${n}개`,
  commits: n => `커밋 ${n}개`,
  newFile: '새 파일',
  moreFiles: n => `외 ${n}개`,
  notPushedYet: '아직 push 안 함',
  loading: '읽는 중…',
  copyHash: hash => `해시 복사 ${hash}`,
  copyFile: path => `경로 복사 ${path}`,
  copied: text => `복사함: ${text}`,
  setRoot: '여기서 스캔',
  copy: '경로 복사',

  noRepos: depth => `깊이 ${depth} 안에 git 저장소가 없습니다.`,
  noChangedRepos: '변경된 저장소가 없습니다. 모두 깨끗하고 동기화되어 있습니다.',
  moreRows: n => `${n}개를 더 표시하지 않았습니다. 폴더를 접거나, 변경만 보거나, 더 작은 폴더를 스캔하세요.`,
  hiddenClean: n => `깨끗한 저장소 ${n}개 숨김`,

  gitMissingTitle: 'git을 찾을 수 없습니다',
  gitMissingBody: '저장소 위치만 표시합니다. git을 설치하고 PATH에 추가한 뒤 다시 확인하세요.',
  gitOldTitle: (version, min) => `git ${version}은 너무 오래된 버전입니다 (${min} 이상 필요)`,
  gitOldBody: '브랜치만 표시하고 변경 상태는 건너뜁니다. git을 업데이트한 뒤 다시 확인하세요.',
  gitDownload: 'git 내려받기 (git-scm.com)',
  checkAgain: '다시 확인',
  gitVersion: version => (version ? `git ${version}` : 'git 없음'),

  settingFolder: '스캔할 폴더',
  rootPlaceholder: '폴더 경로 (예: D:\\projects)',
  apply: '적용',
  rootCommandHint: '/git-workspace <폴더 경로>',
  sessionFolderButton: '세션 폴더',
  parentFolderButton: '상위 폴더',
  settingRecent: '최근 폴더',
  settingDepth: '스캔 깊이',
  settingRows: '행',
  expandAll: '모두 펼치기',
  collapseAll: '모두 접기',
  settingBand: '채팅창 위 상태 줄',
  on: '켜짐',
  off: '꺼짐',
  settingLegend: '기호',
  legendSign: { '+': '스테이지', '~': '수정', '?': '새 파일', '!': '충돌', '↑': '보낼 커밋', '↓': '받을 커밋', '✓': '깨끗함', '⚠': '상태 건너뜀' },
  legendIcon: { repo: '저장소', folder: '폴더', worktree: '워크트리', submodule: '서브모듈' },

  band: {
    open: 'Git 워크스페이스 열기',
    details: '자세히',
    clean: '변경 없음',
    unread: '변경 확인 못 함',
    resolve: '충돌 해결…',
    commit: '커밋…',
    push: '푸시…',
    pull: '풀…',
    ask: {
      resolve: where => `${where ? `${where}의 ` : ''}병합 충돌을 해결하고, 애매한 부분은 나에게 물어봐줘.`,
      commit: where => `${where ? `${where}의 ` : ''}현재 변경 사항을 알맞은 메시지로 커밋해줘.`,
      push: where => `${where ? `${where}의 ` : ''}아직 올리지 않은 커밋을 push 해줘.`,
      pull: where => `${where ? `${where}의 ` : ''}새 커밋을 pull 하고 무엇이 바뀌었는지 알려줘.`,
    },
    hide: '이 줄 숨기기',
    hideShort: '숨기기',
    hidden: '숨겼습니다. Git 워크스페이스 패널의 설정에서 다시 켤 수 있습니다.',
    noChatBox: '지금은 채팅창에 글을 넣을 수 없습니다',
    stripAlt: (n, days) => `최근 ${days}일 동안 커밋 ${n}개`,
  },
}

export const STRINGS: Record<Lang, Strings> = { en, ko }
