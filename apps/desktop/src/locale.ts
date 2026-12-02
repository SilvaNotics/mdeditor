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
  cut: ['Cut', '剪切', '切り取り', 'Couper', 'Ausschneiden', 'Вырезать'],
  copy: ['Copy', '复制', 'コピー', 'Copier', 'Kopieren', 'Копировать'],
  paste: ['Paste', '粘贴', '貼り付け', 'Coller', 'Einfügen', 'Вставить'],
  selectAll: ['Select all', '全选', 'すべて選択', 'Tout sélectionner', 'Alles auswählen', 'Выделить всё'],
  insert: ['Insert', '插入', '挿入', 'Insérer', 'Einsetzen', 'Вставка'],
  format: ['Format', '格式', '書式', 'Format', 'Format', 'Формат'],
  table: ['Table', '表格', '表', 'Tableau', 'Tabelle', 'Таблица'],
  image: ['Image', '图片', '画像', 'Image', 'Bild', 'Изображение'],
  insertTable: ['Insert table', '插入表格', '表を挿入', 'Insérer un tableau', 'Tabelle einfügen', 'Вставить таблицу'],
  customTable: ['Custom table', '自定义表格', 'カスタム表', 'Tableau personnalisé', 'Eigene Tabelle', 'Своя таблица'],
  rows: ['Rows', '行', '行', 'Lignes', 'Zeilen', 'Строки'],
  columns: ['Columns', '列', '列', 'Colonnes', 'Spalten', 'Столбцы'],
  create: ['Create', '创建', '作成', 'Créer', 'Erstellen', 'Создать'],
  tableSize: ['{columns} × {rows} table', '{columns} × {rows} 表格', '{columns} × {rows} の表', 'Tableau {columns} × {rows}', 'Tabelle {columns} × {rows}', 'Таблица {columns} × {rows}'],
  editorMenu: ['Editor actions', '编辑操作', '編集操作', 'Actions d’édition', 'Editor-Aktionen', 'Действия редактора'],
  export: ['Export', '导出', 'エクスポート', 'Exporter', 'Exportieren', 'Экспорт'],
  exportPdf: ['PDF', 'PDF', 'PDF', 'PDF', 'PDF', 'PDF'],
  exportEpub: ['EPUB', 'EPUB', 'EPUB', 'EPUB', 'EPUB', 'EPUB'],
  exportWord: ['Word', 'Word', 'Word', 'Word', 'Word', 'Word'],
  exported: ['Exported {name}', '已导出 {name}', '{name} をエクスポートしました', '{name} exporté', '{name} exportiert', '{name} экспортирован'],
  exportFailed: ['Export failed', '导出失败', 'エクスポートに失敗しました', 'Échec de l’exportation', 'Export fehlgeschlagen', 'Не удалось экспортировать'],
  exportRemoteImages: ['{count} remote images were not embedded in the export.', '有 {count} 张远程图片未包含在导出文件中。', '{count} 個のリモート画像はエクスポートに含まれていません。', '{count} images distantes n’ont pas été intégrées à l’export.', '{count} externe Bilder wurden nicht in den Export eingebettet.', '{count} удалённых изображений не включены в экспорт.'],
  exportMissingImages: ['{count} local images could not be read and are missing from the export.', '有 {count} 张本地图片无法读取，导出文件中缺失。', '{count} 個のローカル画像を読み取れず、エクスポートに含まれていません。', '{count} images locales n’ont pas pu être lues et manquent à l’export.', '{count} lokale Bilder konnten nicht gelesen werden und fehlen im Export.', '{count} локальных изображений не удалось прочитать, они отсутствуют в экспорте.'],
  importMenu: ['Import…', '导入…', 'インポート…', 'Importer…', 'Importieren…', 'Импорт…'],
  importFailed: ['Import failed', '导入失败', 'インポートに失敗しました', 'Échec de l’importation', 'Import fehlgeschlagen', 'Не удалось импортировать'],
  importNeedsKey: ['Add a MinerU API key in Settings to import PDF or Word files.', '请在设置中填写 MinerU API 密钥，以导入 PDF 或 Word 文件。', 'PDF または Word をインポートするには、設定で MinerU API キーを入力してください。', 'Ajoutez une clé API MinerU dans les paramètres pour importer des fichiers PDF ou Word.', 'Geben Sie in den Einstellungen einen MinerU-API-Schlüssel ein, um PDF- oder Word-Dateien zu importieren.', 'Добавьте ключ API MinerU в настройках, чтобы импортировать PDF или Word.'],
  importNoFolder: ['No folder is open, so the imported note will open in a new tab. Save it to choose a location.', '未打开文件夹，导入的笔记将在新标签页中打开，请保存时选择位置。', 'フォルダーが開かれていないため、インポートしたノートは新しいタブで開きます。保存時に場所を選んでください。', 'Aucun dossier n’est ouvert : la note importée s’ouvrira dans un nouvel onglet. Enregistrez-la pour choisir son emplacement.', 'Kein Ordner geöffnet: Die importierte Notiz öffnet sich in einem neuen Tab. Beim Speichern wählen Sie den Ort.', 'Папка не открыта: импортированная заметка откроется в новой вкладке. Укажите место при сохранении.'],
  importDone: ['Imported {name}', '已导入 {name}', '{name} をインポートしました', '{name} importé', '{name} importiert', '{name} импортирован'],
  importUploading: ['Uploading the document…', '正在上传文档…', '文書をアップロードしています…', 'Envoi du document…', 'Dokument wird hochgeladen…', 'Отправка документа…'],
  importReading: ['Converting the EPUB on this computer…', '正在本机转换 EPUB…', 'EPUB をこのコンピューターで変換しています…', 'Conversion de l’EPUB sur cet ordinateur…', 'EPUB wird auf diesem Computer konvertiert…', 'Преобразование EPUB на этом компьютере…'],
  importPreparing: ['Preparing the import…', '正在准备导入…', 'インポートを準備しています…', 'Préparation de l’import…', 'Import wird vorbereitet…', 'Подготовка импорта…'],
  importProcessing: ['MinerU is converting the document…', 'MinerU 正在转换文档…', 'MinerU が文書を変換しています…', 'MinerU convertit le document…', 'MinerU konvertiert das Dokument…', 'MinerU преобразует документ…'],
  importDownloading: ['Downloading the converted note…', '正在下载转换结果…', '変換結果をダウンロードしています…', 'Téléchargement du résultat…', 'Ergebnis wird heruntergeladen…', 'Загрузка результата…'],
  importPages: ['{done} of {total} pages', '已处理 {done}/{total} 页', '{done}/{total} ページ', '{done} pages sur {total}', '{done} von {total} Seiten', 'Страниц: {done} из {total}'],
  importUnsupported: ['Choose a PDF, EPUB or Word document.', '请选择 PDF、EPUB 或 Word 文档。', 'PDF、EPUB、Word のいずれかを選択してください。', 'Choisissez un document PDF, EPUB ou Word.', 'Wählen Sie ein PDF-, EPUB- oder Word-Dokument.', 'Выберите документ PDF, EPUB или Word.'],
  importUnauthorized: ['MinerU rejected the API key.', 'MinerU 拒绝了该 API 密钥。', 'MinerU が API キーを拒否しました。', 'MinerU a refusé la clé API.', 'MinerU hat den API-Schlüssel abgelehnt.', 'MinerU отклонил ключ API.'],
  importNetwork: ['Could not reach MinerU. Check the connection and the API key.', '无法连接 MinerU，请检查网络和 API 密钥。', 'MinerU に接続できません。通信と API キーを確認してください。', 'Impossible de joindre MinerU. Vérifiez la connexion et la clé API.', 'MinerU ist nicht erreichbar. Prüfen Sie Verbindung und API-Schlüssel.', 'Не удалось связаться с MinerU. Проверьте соединение и ключ API.'],
  importRejected: ['MinerU could not convert this document: {message}', 'MinerU 无法转换该文档：{message}', 'MinerU はこの文書を変換できませんでした: {message}', 'MinerU n’a pas pu convertir ce document : {message}', 'MinerU konnte dieses Dokument nicht konvertieren: {message}', 'MinerU не смог преобразовать документ: {message}'],
  importTooLarge: ['The file is larger than MinerU accepts (200 MB).', '文件超过了 MinerU 允许的大小（200 MB）。', 'ファイルが MinerU の上限（200 MB）を超えています。', 'Le fichier dépasse la limite de MinerU (200 Mo).', 'Die Datei überschreitet das MinerU-Limit (200 MB).', 'Файл превышает ограничение MinerU (200 МБ).'],
  importBusy: ['Another import is still running.', '另一个导入任务仍在进行中。', '別のインポートが実行中です。', 'Une autre importation est en cours.', 'Ein anderer Import läuft noch.', 'Другой импорт ещё выполняется.'],
  mineru: ['Document import', '文档导入', '文書のインポート', 'Import de documents', 'Dokumentimport', 'Импорт документов'],
  mineruKey: ['MinerU API key', 'MinerU API 密钥', 'MinerU API キー', 'Clé API MinerU', 'MinerU-API-Schlüssel', 'Ключ API MinerU'],
  mineruEnabled: ['Enable PDF and Word import', '启用 PDF 与 Word 导入', 'PDF と Word のインポートを有効にする', 'Activer l’import PDF et Word', 'PDF- und Word-Import aktivieren', 'Включить импорт PDF и Word'],
  mineruLanguage: ['OCR language', '识别语言', 'OCR 言語', 'Langue de reconnaissance', 'OCR-Sprache', 'Язык распознавания'],
  mineruAutoLanguage: ['Auto (let the model detect it)', '自动检测（交给模型判断）', '自動検出（モデルに任せる）', 'Automatique (détection par le modèle)', 'Automatisch (Modell entscheidet)', 'Автоматически (определяет модель)'],
  mineruKeyHint: ['PDF and Word files are uploaded to mineru.net for conversion. The key is stored as plain text in settings.json.', 'PDF 与 Word 文件会上传到 mineru.net 进行转换。密钥以明文保存在 settings.json 中。', 'PDF と Word は変換のため mineru.net にアップロードされます。キーは settings.json に平文で保存されます。', 'Les fichiers PDF et Word sont envoyés à mineru.net pour conversion. La clé est stockée en clair dans settings.json.', 'PDF- und Word-Dateien werden zur Konvertierung an mineru.net hochgeladen. Der Schlüssel wird im Klartext in settings.json gespeichert.', 'Файлы PDF и Word отправляются на mineru.net для преобразования. Ключ хранится открытым текстом в settings.json.'],
  mineruKeyRequired: ['Add an API key before enabling import.', '请先填写 API 密钥再启用导入。', 'インポートを有効にする前に API キーを入力してください。', 'Ajoutez une clé API avant d’activer l’import.', 'Geben Sie vor dem Aktivieren einen API-Schlüssel ein.', 'Добавьте ключ API перед включением импорта.'],
  mineruDocs: ['Open the MinerU API page', '打开 MinerU API 页面', 'MinerU API ページを開く', 'Ouvrir la page API MinerU', 'MinerU-API-Seite öffnen', 'Открыть страницу API MinerU'],
  showKey: ['Show API key', '显示 API 密钥', 'API キーを表示', 'Afficher la clé API', 'API-Schlüssel anzeigen', 'Показать ключ API'],
  hideKey: ['Hide API key', '隐藏 API 密钥', 'API キーを隠す', 'Masquer la clé API', 'API-Schlüssel ausblenden', 'Скрыть ключ API'],
  importCancelled: ['Import cancelled', '导入已取消', 'インポートを中止しました', 'Importation annulée', 'Import abgebrochen', 'Импорт отменён'],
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
