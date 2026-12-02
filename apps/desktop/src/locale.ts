import { createContext, useContext } from 'react';

export const languages = {
  en: 'English', zh: '简体中文', ja: '日本語', fr: 'Français', de: 'Deutsch', ru: 'Русский',
} as const;
export type Language = keyof typeof languages;
const locales: Language[] = ['en', 'zh', 'ja', 'fr', 'de', 'ru'];
export const languageContext = createContext<Language>('en');

export function supportedLanguage(raw: string): Language {
  const base = raw.toLowerCase().split('-')[0];
  return locales.find((locale) => locale === base) ?? 'en';
}

// One entry per locale, in `locales` order. The tuple type makes a missing
// translation a compile error instead of a silent fallback to English.
type Translation = readonly [string, string, string, string, string, string];

export const messages = {
  files: ['Files', '文件', 'ファイル', 'Fichiers', 'Dateien', 'Файлы'],
  openFolder: ['Open folder', '打开文件夹', 'フォルダーを開く', 'Ouvrir un dossier', 'Ordner öffnen', 'Открыть папку'],
  closeFolder: ['Close folder', '关闭文件夹', 'フォルダーを閉じる', 'Fermer le dossier', 'Ordner schließen', 'Закрыть папку'],
  changeFolder: ['Change folder: {name}', '切换文件夹：{name}', 'フォルダーを変更: {name}', 'Changer de dossier : {name}', 'Ordner wechseln: {name}', 'Сменить папку: {name}'],
  refreshFolder: ['Refresh folder', '刷新文件夹', 'フォルダーを更新', 'Actualiser le dossier', 'Ordner aktualisieren', 'Обновить папку'],
  noFiles: ['No Markdown files', '没有 Markdown 文件', 'Markdown ファイルがありません', 'Aucun fichier Markdown', 'Keine Markdown-Dateien', 'Нет файлов Markdown'],
  loading: ['Loading…', '加载中…', '読み込み中…', 'Chargement…', 'Wird geladen…', 'Загрузка…'],
  newNote: ['New note', '新建笔记', '新規ノート', 'Nouvelle note', 'Neue Notiz', 'Новая заметка'],
  newFile: ['New file', '新建文件', '新規ファイル', 'Nouveau fichier', 'Neue Datei', 'Новый файл'],
  newFolder: ['New folder', '新建文件夹', '新しいフォルダー', 'Nouveau dossier', 'Neuer Ordner', 'Новая папка'],
  renameEntry: ['Rename', '重命名', '名前を変更', 'Renommer', 'Umbenennen', 'Переименовать'],
  deleteEntry: ['Delete', '删除', '削除', 'Supprimer', 'Löschen', 'Удалить'],
  deleteFile: ['Delete {name}?', '删除 {name}？', '{name} を削除しますか？', 'Supprimer {name} ?', '{name} löschen?', 'Удалить {name}?'],
  deleteFolder: ['Delete the folder {name} and everything inside it?', '删除文件夹 {name} 及其中的全部内容？', 'フォルダー {name} とその中身をすべて削除しますか？', 'Supprimer le dossier {name} et tout son contenu ?', 'Ordner {name} und seinen gesamten Inhalt löschen?', 'Удалить папку {name} и всё её содержимое?'],
  deleteCannotUndo: ['This cannot be undone.', '此操作无法撤销。', 'この操作は元に戻せません。', 'Cette action est irréversible.', 'Dies lässt sich nicht rückgängig machen.', 'Это действие нельзя отменить.'],
  revealInFolder: ['Show in file manager', '在文件管理器中显示', 'ファイルマネージャーで表示', 'Afficher dans le gestionnaire de fichiers', 'Im Dateimanager anzeigen', 'Показать в файловом менеджере'],
  entryName: ['Name', '名称', '名前', 'Nom', 'Name', 'Имя'],
  treeActions: ['File actions', '文件操作', 'ファイル操作', 'Actions sur le fichier', 'Dateiaktionen', 'Действия с файлом'],
  startWriting: ['Start writing', '开始写作', '書き始める', 'Commencer à écrire', 'Jetzt schreiben', 'Начать писать'],
  openFile: ['Open file', '打开文件', 'ファイルを開く', 'Ouvrir un fichier', 'Datei öffnen', 'Открыть файл'],
  untitled: ['Untitled.md', '未命名.md', '無題.md', 'Sans titre.md', 'Unbenannt.md', 'Без названия.md'],
  resizeFiles: ['Resize file sidebar', '调整文件侧栏宽度', 'ファイルサイドバーの幅を変更', 'Redimensionner le volet des fichiers', 'Dateileiste skalieren', 'Изменить ширину панели файлов'],
  resizeOutline: ['Resize outline', '调整大纲宽度', 'アウトラインの幅を変更', 'Redimensionner le plan', 'Gliederung skalieren', 'Изменить ширину структуры'],
  fileSidebar: ['File sidebar', '文件侧栏', 'ファイルサイドバー', 'Volet des fichiers', 'Dateileiste', 'Панель файлов'],
  tabs: ['Open documents', '打开的文档', '開いている文書', 'Documents ouverts', 'Offene Dokumente', 'Открытые документы'],
  closeTab: ['Close {name}', '关闭 {name}', '{name} を閉じる', 'Fermer {name}', '{name} schließen', 'Закрыть {name}'],
  newTab: ['New tab', '新建标签页', '新しいタブ', 'Nouvel onglet', 'Neuer Tab', 'Новая вкладка'],
  fileMenu: ['File', '文件', 'ファイル', 'Fichier', 'Datei', 'Файл'],
  editMenu: ['Edit', '编辑', '編集', 'Édition', 'Bearbeiten', 'Правка'],
  live: ['Live preview', '实时预览', 'ライブプレビュー', 'Aperçu en direct', 'Live-Vorschau', 'Живой предпросмотр'],
  source: ['Source', '源码', 'ソース', 'Source', 'Quelltext', 'Исходный текст'],
  reading: ['Reading', '阅读', '閲覧', 'Lecture', 'Lesen', 'Чтение'],
  document: ['Document', '文档', '文書', 'Document', 'Dokument', 'Документ'],
  documentMode: ['Document mode', '文档模式', '文書モード', 'Mode du document', 'Dokumentmodus', 'Режим документа'],
  readOnly: ['Read-only Markdown', '只读 Markdown', '読み取り専用 Markdown', 'Markdown en lecture seule', 'Schreibgeschütztes Markdown', 'Markdown только для чтения'],
  outline: ['Outline', '大纲', 'アウトライン', 'Plan', 'Gliederung', 'Структура'],
  noHeadings: ['No headings', '没有标题', '見出しがありません', 'Aucun titre', 'Keine Überschriften', 'Нет заголовков'],
  untitledHeading: ['Untitled heading', '无标题', '無題の見出し', 'Titre sans nom', 'Unbenannte Überschrift', 'Заголовок без названия'],
  outlineHeading: ['Heading level {level}: {name}', '{level} 级标题：{name}', 'レベル {level} の見出し: {name}', 'Titre de niveau {level} : {name}', 'Überschrift der Ebene {level}: {name}', 'Заголовок уровня {level}: {name}'],
  collapseSection: ['Collapse section', '收起这一节', 'この節を折りたたむ', 'Replier la section', 'Abschnitt einklappen', 'Свернуть раздел'],
  expandSection: ['Expand section', '展开这一节', 'この節を展開する', 'Déplier la section', 'Abschnitt ausklappen', 'Развернуть раздел'],
  jumpToHeading: ['Double-click to jump to this heading', '双击跳转到该标题', 'ダブルクリックで見出しへ移動', 'Double-cliquez pour aller à ce titre', 'Doppelklick springt zu dieser Überschrift', 'Двойной щелчок переходит к заголовку'],
  cursorPosition: ['Ln {line}, Col {column}', '第 {line} 行，第 {column} 列', '{line} 行、{column} 列', 'L. {line}, col. {column}', 'Z. {line}, Sp. {column}', 'Стр. {line}, стлб. {column}'],
  save: ['Save', '保存', '保存', 'Enregistrer', 'Speichern', 'Сохранить'],
  saveAs: ['Save As…', '另存为…', '名前を付けて保存…', 'Enregistrer sous…', 'Speichern unter…', 'Сохранить как…'],
  saveChanges: ['Save changes?', '保存修改？', '変更を保存しますか？', 'Enregistrer les modifications ?', 'Änderungen speichern?', 'Сохранить изменения?'],
  unsavedFile: ['{name} has unsaved changes.', '{name} 有未保存的修改。', '{name} に未保存の変更があります。', '{name} contient des modifications non enregistrées.', '{name} enthält ungespeicherte Änderungen.', 'В файле {name} есть несохранённые изменения.'],
  unsavedChanges: ['Unsaved changes', '未保存的修改', '未保存の変更', 'Modifications non enregistrées', 'Ungespeicherte Änderungen', 'Несохранённые изменения'],
  cancel: ['Cancel', '取消', 'キャンセル', 'Annuler', 'Abbrechen', 'Отмена'],
  discard: ['Discard', '放弃修改', '破棄', 'Ignorer', 'Verwerfen', 'Не сохранять'],
  saving: ['Saving…', '正在保存…', '保存中…', 'Enregistrement…', 'Wird gespeichert…', 'Сохранение…'],
  saveFailed: ['Save failed', '保存失败', '保存に失敗しました', 'Échec de l’enregistrement', 'Speichern fehlgeschlagen', 'Не удалось сохранить'],
  savePending: ['Autosave pending', '等待自动保存', '自動保存待ち', 'Enregistrement auto. en attente', 'Automatisches Speichern ausstehend', 'Ожидание автосохранения'],
  unsavedDraft: ['Unsaved draft', '未保存的草稿', '未保存の下書き', 'Brouillon non enregistré', 'Ungespeicherter Entwurf', 'Несохранённый черновик'],
  saved: ['Saved', '已保存', '保存済み', 'Enregistré', 'Gespeichert', 'Сохранено'],
  retrySave: ['Retry save', '重试保存', '保存を再試行', 'Réessayer', 'Erneut speichern', 'Повторить сохранение'],
  dismissError: ['Dismiss error', '关闭错误提示', 'エラーを閉じる', 'Masquer l’erreur', 'Fehler ausblenden', 'Скрыть ошибку'],
  diskConflict: ['The file changed on disk or cannot be read. Use Save As to keep your edits in another file.', '磁盘上的文件已变化或无法读取。请使用「另存为」将修改保存到其他文件。', 'ファイルが変更されたか、読み取れません。「名前を付けて保存」で変更を別のファイルに保存してください。', 'Le fichier a changé sur le disque ou est illisible. Utilisez « Enregistrer sous » pour conserver vos modifications.', 'Die Datei wurde auf dem Datenträger geändert oder ist nicht lesbar. Speichern Sie Ihre Änderungen über „Speichern unter“ in einer anderen Datei.', 'Файл изменён на диске или недоступен для чтения. Воспользуйтесь командой «Сохранить как», чтобы сохранить правки в другом файле.'],
  alreadyOpen: ['That file is already open in another tab', '该文件已在其他标签页打开', 'そのファイルは別のタブで開いています', 'Ce fichier est déjà ouvert dans un autre onglet', 'Diese Datei ist bereits in einem anderen Tab geöffnet', 'Этот файл уже открыт в другой вкладке'],
  previewTooLarge: ['The preview is too large to display. Reduce the document or switch to Source.', '渲染后的预览过大，无法显示。请缩减文档内容或切换到源码模式。', 'プレビューが大きすぎて表示できません。文書を減らすか、ソース表示に切り替えてください。', 'L’aperçu est trop volumineux pour être affiché. Réduisez le document ou passez à la source.', 'Die Vorschau ist zu groß zum Anzeigen. Verkleinern Sie das Dokument oder wechseln Sie zur Quelle.', 'Предпросмотр слишком велик для отображения. Уменьшите документ или переключитесь в режим исходного текста.'],
  settings: ['Settings', '设置', '設定', 'Paramètres', 'Einstellungen', 'Настройки'],
  copyCode: ['Copy code', '复制代码', 'コードをコピー', 'Copier le code', 'Code kopieren', 'Скопировать код'],
  copiedCode: ['Copied', '已复制', 'コピーしました', 'Copié', 'Kopiert', 'Скопировано'],
  close: ['Close', '关闭', '閉じる', 'Fermer', 'Schließen', 'Закрыть'],
  quit: ['Quit MDEditor', '退出 MDEditor', 'MDEditor を終了', 'Quitter MDEditor', 'MDEditor beenden', 'Выйти из MDEditor'],
  minimize: ['Minimize', '最小化', '最小化', 'Réduire', 'Minimieren', 'Свернуть'],
  maximize: ['Maximize', '最大化', '最大化', 'Agrandir', 'Maximieren', 'Развернуть'],
  restore: ['Restore', '还原', '元に戻す', 'Restaurer', 'Wiederherstellen', 'Восстановить'],
  language: ['Language', '界面语言', '表示言語', 'Langue', 'Sprache', 'Язык интерфейса'],
  appearance: ['Appearance', '外观', '外観', 'Apparence', 'Darstellung', 'Внешний вид'],
  theme: ['Theme', '主题', 'テーマ', 'Thème', 'Design', 'Тема'],
  builtIn: ['Built-in themes', '内置主题', '組み込みテーマ', 'Thèmes intégrés', 'Integrierte Designs', 'Встроенные темы'],
  custom: ['Custom themes', '自定义主题', 'カスタムテーマ', 'Thèmes personnalisés', 'Eigene Designs', 'Пользовательские темы'],
  themeDirectory: ['Custom theme folder', '自定义主题目录', 'カスタムテーマのフォルダー', 'Dossier des thèmes personnalisés', 'Ordner für eigene Designs', 'Папка пользовательских тем'],
  reloadThemes: ['Reload themes', '重新加载主题', 'テーマを再読み込み', 'Recharger les thèmes', 'Designs neu laden', 'Перезагрузить темы'],
  systemTheme: ['Follow system', '跟随系统', 'システムに合わせる', 'Suivre le système', 'Systemeinstellung verwenden', 'Как в системе'],
  invalidTheme: ['{file}: invalid theme', '{file}：无效的主题', '{file}: 無効なテーマ', '{file} : thème non valide', '{file}: ungültiges Design', '{file}: недопустимая тема'],
  unavailableTheme: ['Theme unavailable: {name}', '主题不可用：{name}', 'テーマを使用できません: {name}', 'Thème indisponible : {name}', 'Design nicht verfügbar: {name}', 'Тема недоступна: {name}'],
  undo: ['Undo', '撤销', '元に戻す', 'Annuler', 'Rückgängig', 'Отменить'],
  redo: ['Redo', '重做', 'やり直す', 'Rétablir', 'Wiederholen', 'Повторить'],
  findReplace: ['Find and replace…', '查找和替换…', '検索と置換…', 'Rechercher et remplacer…', 'Suchen und ersetzen…', 'Найти и заменить…'],
  bold: ['Bold', '粗体', '太字', 'Gras', 'Fett', 'Полужирный'],
  italic: ['Italic', '斜体', '斜体', 'Italique', 'Kursiv', 'Курсив'],
  strikethrough: ['Strikethrough', '删除线', '取り消し線', 'Barré', 'Durchgestrichen', 'Зачёркнутый'],
  inlineCode: ['Inline code', '行内代码', 'インラインコード', 'Code en ligne', 'Inline-Code', 'Встроенный код'],
  codeBlock: ['Code block', '代码块', 'コードブロック', 'Bloc de code', 'Codeblock', 'Блок кода'],
  link: ['Link', '链接', 'リンク', 'Lien', 'Link', 'Ссылка'],
  heading: ['Heading {level}', '{level} 级标题', '見出し {level}', 'Titre {level}', 'Überschrift {level}', 'Заголовок {level}'],
  quote: ['Blockquote', '引用', '引用', 'Citation', 'Zitat', 'Цитата'],
  bullets: ['Bulleted list', '无序列表', '箇条書き', 'Liste à puces', 'Aufzählung', 'Маркированный список'],
  numbers: ['Numbered list', '有序列表', '番号付きリスト', 'Liste numérotée', 'Nummerierte Liste', 'Нумерованный список'],
  tasks: ['Task list', '任务列表', 'タスクリスト', 'Liste de tâches', 'Aufgabenliste', 'Список задач'],
  divider: ['Horizontal rule', '分隔线', '水平線', 'Séparateur horizontal', 'Horizontale Linie', 'Горизонтальная линия'],
  find: ['Find', '查找', '検索', 'Rechercher', 'Suchen', 'Найти'],
  replace: ['Replace', '替换', '置換', 'Remplacer', 'Ersetzen', 'Заменить'],
  replaceAll: ['Replace all', '全部替换', 'すべて置換', 'Tout remplacer', 'Alle ersetzen', 'Заменить все'],
  next: ['Next', '下一个', '次へ', 'Suivant', 'Weiter', 'Далее'],
  previous: ['Previous', '上一个', '前へ', 'Précédent', 'Zurück', 'Назад'],
  all: ['All', '全部', 'すべて', 'Tout', 'Alle', 'Все'],
  matchCase: ['Match case', '区分大小写', '大文字と小文字を区別', 'Respecter la casse', 'Groß-/Kleinschreibung', 'Учитывать регистр'],
  regexp: ['RegExp', '正则表达式', '正規表現', 'Expression régulière', 'Regulärer Ausdruck', 'Регулярное выражение'],
  wholeWord: ['Whole word', '全字匹配', '単語単位', 'Mot entier', 'Ganzes Wort', 'Слово целиком'],
} satisfies Record<string, Translation>;

export type Message = keyof typeof messages;

export function translate(language: Language, key: Message, fields?: Record<string, string | number>) {
  const text = messages[key][locales.indexOf(language)] ?? messages[key][0];
  return text.replace(/\{(\w+)\}/g, (part, name: string) => String(fields?.[name] ?? part));
}

export function useTranslation() {
  const lang = useContext(languageContext);
  return (key: Message, fields?: Record<string, string | number>) => translate(lang, key, fields);
}

export function localError(raw: string, language: Language) {
  for (const key of ['diskConflict', 'alreadyOpen', 'previewTooLarge'] as const) {
    if (raw === messages[key][0]) return translate(language, key);
  }
  return raw;
}
