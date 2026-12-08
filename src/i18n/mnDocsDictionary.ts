/**
 * Extended Mongolian (mn) UI dictionary covering step-by-step Node Guides,
 * template cards, admin catalog editors, ticket support, canvas actions,
 * and validation/runtime messages so 100% of visible UI text translates cleanly.
 */
export const MN_EXTENDED_PHRASES: Record<string, string> = {
  // Missing UI buttons, labels, filters & states
  'A2U — Visual Automation Platform': 'A2U — Визуал Автоматжуулалтын Платформ',
  'A2U — Visual Workflow Automation': 'A2U — Визуал Автоматжуулалтын Платформ',
  'New': 'Шинэ',
  'New Card': 'Шинэ карт',
  'New Flow Group Here': 'Энд шинэ бүлэг үүсгэх',
  'New Issue': 'Шинэ асуудал',
  'New Item': 'Шинэ бичлэг',
  'New Task': 'Шинэ даалгавар',
  'New automation workflow': 'Шинэ автоматжуулалтын урсгал',
  'Duplicate Node': 'Зангилаа хувилах',
  'Duplicate workflow': 'Урсгал хувилах',
  'Tidy Layout': 'Байрлал цэгцлэх',
  'Sync': 'Синк хийх',
  'Loading': 'Ачааллаж байна',
  'Loading conversation…': 'Харилцан яриа ачаалж байна…',
  'Loading merchant connections…': 'Мерчант холболтуудыг ачаалж байна…',
  'Loading plans…': 'Багцуудыг ачаалж байна…',
  'Loading tickets…': 'Хүсэлтүүдийг ачаалж байна…',
  'Syncing USD ⇄ MNT exchange rate…': 'USD ⇄ MNT валютын ханш шинэчилж байна…',
  'Manage supported languages': 'Дэмжих хэлнүүдийг удирдах',
  'Edit usage plan': 'Хэрэглээний багц засах',
  'Edit workspace language': 'Ажлын орчны хэл засах',
  'English name': 'Англи нэр',
  'Native name': 'Үндсэн нэр',
  'Load English keys': 'Англи түлхүүр ачаалах',
  'Monthly price (USD)': 'Сарын үнэ (USD)',
  'Offer yearly billing': 'Жилийн төлбөр санал болгох',
  'My Plan': 'Миний багц',
  'My Usage': 'Миний хэрэглээ',
  'Last 24 hours': 'Сүүлийн 24 цаг',
  'Last 7 days': 'Сүүлийн 7 хоног',
  'Last 30 days': 'Сүүлийн 30 хоног',
  'Last Active': 'Сүүлд идэвхтэй',
  'Most daily runs': 'Өдрийн гүйцэтгэл ихтэй',
  'Most daily AI requests': 'Өдрийн AI хүсэлт ихтэй',
  'Most monthly AI tokens': 'Сарын AI токен ихтэй',
  'Near or over quota': 'Квотод дөхсөн эсвэл давсан',
  'Sort usage accounts': 'Бүртгэлүүдийг эрэмбэлэх',
  'No accounts match these filters.': 'Шүүлтүүрт тохирох бүртгэл олдсонгүй.',
  'No activity yet': 'Одоогоор идэвхжил байхгүй',
  'No usage recorded': 'Хэрэглээ бүртгэгдээгүй',
  'No description': 'Тайлбаргүй',
  'No tickets match this filter.': 'Шүүлтүүрт тохирох хүсэлт олдсонгүй.',
  'None selected': 'Сонгоогүй',
  'Node ID': 'Зангилааны ID',
  'Node Output': 'Зангилааны гаралт',
  'Node Type': 'Зангилааны төрөл',
  'Node execution failed': 'Зангилааны гүйцэтгэл амжилтгүй боллоо',
  'Notifications': 'Мэдэгдэл',
  'Off': 'Унтарсан',
  'Email': 'Имэйл',
  'Email Body': 'Имэйлийн агуулга',
  'First Name': 'Нэр',
  'Key': 'Түлхүүр',
  'Leads': 'Харилцагчид',
  'Project': 'Төсөл',
  'Repository': 'Репозитори',
  'Resource': 'Нөөц',
  'Store Domain': 'Дэлгүүрийн домэйн',
  'Spreadsheet ID': 'Хүснэгтийн ID',
  'Team ID': 'Багийн ID',
  'Task': 'Даалгавар',
  'Text': 'Текст',
  'Markdown': 'Markdown',
  'JavaScript': 'JavaScript',
  'Platforms': 'Платформууд',
  'Pipeline Overview': 'Урсгалын ерөнхий зураг',
  'Structured JSON': 'Бүтэцлэгдсэн JSON',
  'Single-Node Debug': 'Дан зангилаа шалгах',
  'Single-node tests': 'Дан зангилааны туршилт',
  'Succeeded': 'Амжилттай',
  'Tickets': 'Хүсэлтүүд',
  'Ticket Support': 'Тусламжийн хүсэлт',
  'Ticket conversation': 'Хүсэлтийн харилцан яриа',
  'Ticket list': 'Хүсэлтийн жагсаалт',
  'Ticket support excluded': 'Тусламжийн хүсэлт багтаагүй',
  'Tickets & customer ops': 'Хүсэлт ба хэрэглэгчийн үйлчилгээ',
  'Submit ticket': 'Хүсэлт илгээх',
  'Support Request': 'Тусламжийн хүсэлт',
  'Support stream unavailable': 'Тусламжийн шууд холболт тасарлаа',
  'This ticket is resolved.': 'Энэ хүсэлт шийдвэрлэгдсэн байна.',
  'Super Admin sections': 'Супер Админы хэсгүүд',
  'Super Admin access includes unlimited workflows, publishing, runs, and AI usage.':
    'Супер Админы эрх нь хязгааргүй урсгал, нийтлэлт, гүйцэтгэл болон AI хэрэглээг олгоно.',
  'Limits apply to manual runs, schedules, webhooks, and AI requests.':
    'Хязгаарлалт нь гар гүйцэтгэл, хуваарь, webhook болон AI хүсэлтүүдэд хамаарна.',
  'Local plan testing.': 'Дотоод багцын туршилт.',
  'No payment required for this plan.': 'Энэ багцад төлбөр шаардлагагүй.',
  'One-time prepaid cycle. Access activates immediately upon verification.':
    'Нэг удаагийн урьдчилсан төлбөр. Баталгаажмагц эрх шууд идэвхжинэ.',
  'Online checkout is currently unavailable for this plan.': 'Энэ багцын онлайн төлбөр түр боломжгүй байна.',
  'Online checkout is currently unavailable.': 'Онлайн төлбөр түр боломжгүй байна.',
  'Verified Payments': 'Баталгаажсан төлбөрүүд',
  'Verified payments': 'Баталгаажсан төлбөрүүд',
  'Invoice code': 'Нэхэмжлэхийн код',
  'Returned from the payment provider': 'Төлбөрийн системээс буцаасан',
  'Create a hosted plan checkout': 'Багцын төлбөрийн холбоос үүсгэх',
  'Create a plan QR invoice': 'Багцын QR нэхэмжлэх үүсгэх',
  'Create a plan checkout or QR invoice': 'Багцын төлбөрийн холбоос эсвэл QR нэхэмжлэх үүсгэх',
  'Create a standalone QR invoice': 'Бие даасан QR нэхэмжлэх үүсгэх',
  'Create a standalone payment link': 'Бие даасан төлбөрийн холбоос үүсгэх',
  'Create an A2U plan checkout with an existing gateway selection.':
    'Сонгосон төлбөрийн системээр A2U багцын төлбөр үүсгэнэ.',
  'Replace this usage-plan checkout with a merchant Payment node for your workflow.':
    'Энэ багцын төлбөрийн зангилааг урсгалын мерчант Төлбөрийн зангилаагаар солино уу.',
  'Usage-plan checkout is available on the A2U website. Use a merchant Payment node for your workflow.':
    'Багцын төлбөр A2U вэбсайт дээр хийгдэнэ. Урсгалдаа мерчант Төлбөрийн зангилаа ашиглана уу.',
  'This workflow starts when a matching standalone payment is verified.':
    'Тохирох бие даасан төлбөр баталгаажмагц энэ урсгал ажиллана.',
  'Dedicated high-volume capacity, rapid 10-second polling, and custom per-user overrides.':
    'Өндөр ачааллын багтаамж, 10 секундийн хурдан шалгалт болон хэрэглэгч бүрт тусгай тохиргоо.',
  'Enable Public About Page & Navigation Link': 'Нээлттэй "Бидний тухай" хуудас ба цэсний холбоосыг идэвхжүүлэх',
  'User Name & Role': 'Хэрэглэгчийн нэр ба эрх',
  'E-Commerce & Finance': 'Цахим худалдаа ба Санхүү',
  'Edit Fields (Set)': 'Талбар засах (Set)',
  'Issue Body': 'Асуудлын дэлгэрэнгүй',
  'JQL search & create issues': 'JQL хайлт ба асуудал үүсгэх',
  'JavaScript transform': 'JavaScript хувиргалт',
  'Join two branches': 'Хоёр салааг нэгтгэх',
  'Linked sub-workflow': 'Холбосон дэд урсгал',
  'List Contacts': 'Харилцагчдын жагсаалт',
  'List Deals': 'Хэлцлүүдийн жагсаалт',
  'List Issues': 'Асуудлуудын жагсаалт',
  'List Orders': 'Захиалгуудын жагсаалт',
  'List Products': 'Бүтээгдэхүүний жагсаалт',
  'List Pull Requests': 'Pull Request-үүдийн жагсаалт',
  'List Repository Issues': 'Репозиторын асуудлууд',
  'List or create issues': 'Асуудал харах эсвэл үүсгэх',
  'List or create records': 'Бичлэг харах эсвэл үүсгэх',
  'Lists & Kanban cards': 'Жагсаалт ба Kanban картууд',
  'Listen for HTTP events': 'HTTP үйл явдал сонсох',
  'Tasks & project boards': 'Даалгавар ба төслийн самбар',
  'Send channel messages': 'Суваг руу мессеж илгээх',
  'Send Notification / Message': 'Мэдэгдэл / Мессеж илгээх',
  'Send via SendGrid': 'SendGrid-ээр илгээх',
  'Send & Run': 'Илгээгээд ажиллуулах',
  'Start workflow manually': 'Урсгалыг гараар эхлүүлэх',
  'Split items into batches': 'Бичлэгүүдийг багц болгон хуваах',
  'Splits workflow execution into True and False ports based on a rule.':
    'Нөхцөлт дүрмээр урсгалын гүйцэтгэлийг Үнэн болон Худал гаралт руу салаална.',
  'Submits checkout payloads to any custom HTTPS merchant API registered in your workspace.':
    'Ажлын орчинд бүртгэсэн дурын тусгай HTTPS төлбөрийн API руу хүсэлт илгээнэ.',
  'Deliver transactional emails through SendGrid v3 Mail Send API.':
    'SendGrid v3 Mail Send API ашиглан гүйлгээний имэйл илгээнэ.',
  'List or create HubSpot CRM contacts and fetch deals via Private App token.':
    'Private App токеноор HubSpot CRM харилцагч авах/үүсгэх болон хэлцэл унших.',
  'List project tasks or create assigned Asana tasks using your Personal Access Token.':
    'Personal Access Token ашиглан Asana төслийн даалгавар харах эсвэл үүсгэх.',
  'List recent Zendesk support tickets or file new customer escalations via Zendesk v2 API.':
    'Zendesk v2 API ашиглан сүүлийн тусламжийн тасалбар авах эсвэл шинээр бүртгэх.',
  'Invokes another saved workflow in your workspace and returns its final output items.':
    'Ажлын орчны өөр хадгалсан урсгалыг дуудаж эцсийн үр дүнг нь буцаана.',
  'Invoke another saved flow': 'Өөр хадгалсан урсгал дуудах',
  'Starts execution on demand when you test inside the editor or click Test Workflow.':
    'Засварлагч дотор турших эсвэл "Урсгал шалгах" товч дарахад шууд ажиллана.',
  'Notify users directly on your Telegram Bot (without a group or channel) or send to a specific chat/channel.':
    'Telegram ботын хэрэглэгч рүү шууд (групп/суваггүйгээр) эсвэл тодорхой чат/суваг руу мэдэгдэл илгээнэ.',
  'Shared Server Gemini Active': 'Дундын серверийн Gemini идэвхтэй',
  'Uses workspace Gemini by default, or attach an external LLM credential.':
    'Анхдагчаар ажлын орчны Gemini ашиглана, эсвэл гадны LLM түлхүүр холбоно уу.',
  'Uses your saved API key from Credentials': 'Түлхүүрүүд хэсэгт хадгалсан таны API түлхүүрийг ашиглана',
  'Uses encrypted custom API keys stored server-side. Only public HTTPS endpoints are permitted.':
    'Сервер дээр шифрлэгдэн хадгалагдсан тусгай API түлхүүр ашиглана. Зөвхөн нээлттэй HTTPS хаяг зөвшөөрнө.',
  'No blocking issues found. Workflow is ready to publish.':
    'Саад болох алдаа илэрсэнгүй. Урсгалыг нийтлэхэд бэлэн.',
  'No upstream data yet. Click "Test step" to run upstream nodes and inspect fields.':
    'Өмнөх алхмын өгөгдөл одоогоор алга. Талбаруудыг шалгахын тулд "Алхам шалгах" дээр дарна уу.',
  'No private Bot DM chats found yet. Open your bot in Telegram and send /start first, or specify a Chat ID.':
    'Хувийн ботын чат олдсонгүй. Эхлээд Telegram дээр бот руугаа /start илгээх эсвэл Chat ID оруулна уу.',

  // Node Guide titles, steps & tips
  'Code (JavaScript) Guide': 'Код (JavaScript) заавар',
  'Edit Fields (Set) Guide': 'Талбар засах (Set) заавар',
  'Filter Guide': 'Шүүлтүүр заавар',
  'IF Branch Guide': 'IF салаалалтын заавар',
  'Switch Router Guide': 'Switch чиглүүлэгчийн заавар',
  'Merge Branches Guide': 'Салаа нэгтгэх (Merge) заавар',
  'Split Out Guide': 'Задлах (Split Out) заавар',
  'Loop Over Items Guide': 'Бичлэгээр давтах заавар',
  'Parallel Fork Guide': 'Зэрэгцээ салаалалтын заавар',
  'Try / Error Guard Guide': 'Алдааны хамгаалалтын заавар',
  'Execute Sub-Workflow Guide': 'Дэд урсгал ажиллуулах заавар',
  'Schedule Trigger Guide': 'Хуваарьт триггерийн заавар',
  'Payment Received Trigger Guide': 'Төлбөр хүлээн авах триггерийн заавар',
  'Payment Status Guide': 'Төлбөрийн төлөв шалгах заавар',
  'Verify Payment Guide': 'Төлбөр баталгаажуулах заавар',
  'QPay Merchant Payment Guide': 'QPay мерчант төлбөрийн заавар',
  'HiPay Merchant Payment Guide': 'HiPay мерчант төлбөрийн заавар',
  'PayPal Merchant Payment Guide': 'PayPal мерчант төлбөрийн заавар',
  'Custom Payment Gateway Guide': 'Тусгай төлбөрийн системийн заавар',
  'AI Text / LLM Chain Guide': 'AI текст / LLM гинжийн заавар',
  'AI Structured Extractor Guide': 'AI бүтэцлэгдсэн задлагчийн заавар',
  'AI Text Classifier Guide': 'AI текст ангилагчийн заавар',
  'Provide a JSON array or object in Sample JSON Payload to simulate realistic upstream fields.':
    'Бодит өгөгдлийг дуурайхын тулд Жишээ JSON талбарт JSON жагсаалт эсвэл объект оруулна уу.',
  'Click "Test step" in the top bar to inject those items directly into downstream nodes.':
    'Өгөгдлийг дараагийн зангилаанууд руу дамжуулахын тулд дээрх "Алхам шалгах" товчийг дарна уу.',
  'Reference sample keys in later steps with {{ $json.yourField }}.':
    'Дараагийн алхмуудад жишээ талбаруудыг {{ $json.yourField }} байдлаар ашиглаарай.',
  'Set a unique Hook Path Slug and choose POST or GET.':
    'Давтагдахгүй Webhook замын нэр (slug) өгч POST эсвэл GET сонгоно уу.',
  'Copy the Live Webhook URL and configure it inside your external app or payment provider.':
    'Шууд Webhook хаягийг хуулж гадны апп эсвэл төлбөрийн системдээ тохируулна уу.',
  'Use "Test Body" and click "Send Test & Capture" to inspect sample payloads before publishing.':
    'Нийтлэхээс өмнө жишээ өгөгдөл шалгахын тулд "Туршилтын өгөгдөл" бичээд "Туршилт илгээж барих" дарна уу.',
  'Publish the workflow so incoming production requests execute automatically.':
    'Бодит хүсэлтүүдийг автоматаар ажиллуулахын тулд урсгалаа нийтлээрэй.',
  'Always publish the workflow for continuous live webhook listening.':
    'Webhook хүсэлтийг тасралтгүй хүлээн авахын тулд урсгалаа заавал нийтлээрэй.',
  'Choose an interval value and unit (seconds, minutes, hours, or days).':
    'Давтамжийн тоо болон нэгжийг (секунд, минут, цаг, өдөр) сонгоно уу.',
  'Connect downstream nodes that fetch records, aggregate reports, or send alerts.':
    'Өгөгдөл татах, тайлан нэгтгэх эсвэл мэдэгдэл илгээх дараагийн зангилаануудыг холбоно уу.',
  'Publish the workflow to keep the server scheduler active even after closing your browser.':
    'Хөтөч хаагдсан ч серверийн хуваарь тасралтгүй ажиллахын тулд урсгалаа нийтлээрэй.',
  'Choose HTTP Method and enter the target URL (expressions like {{ $json.id }} are supported).':
    'HTTP аргыг сонгоод зорилтот URL оруулна уу ({{ $json.id }} мэт илэрхийлэл дэмжинэ).',
  'Attach a saved Credential for automatic Bearer, Custom Header, or Basic Auth injection.':
    'Bearer, Custom Header эсвэл Basic Auth автоматаар нэмэхийн тулд хадгалсан түлхүүр холбоно уу.',
  'Enable "Split JSON array responses" to iterate over API arrays automatically.':
    'API-аас ирэх JSON жагсаалтыг бичлэг бүрээр боловсруулахын тулд жагсаалт задлахыг идэвхжүүлнэ үү.',
  'Select an AI Provider and Model (Built-in Gemini works automatically without extra keys).':
    'AI нийлүүлэгч болон загвараа сонгоно уу (Суурилуулсан Gemini нэмэлт түлхүүргүй ажиллана).',
  'Enter a System Prompt defining tone, output structure, or domain constraints.':
    'Өнгө аяс, гаралтын бүтэц эсвэл дүрмийг тодорхойлох Системийн заавраа бичнэ үү.',
  'Compose the User Prompt using {{ $json.* }} fields from the Input pane.':
    'Оролтын хэсгийн {{ $json.* }} талбаруудыг ашиглан Хэрэглэгчийн хүсэлтээ бичнэ үү.',
  'Choose Output Format (Text or JSON Object) and set Output Field Name.':
    'Гаралтын форматыг (Энгийн текст эсвэл JSON объект) сонгож талбарын нэр өгнө үү.',
  'When Output Format is json, instruct the model to return valid JSON keys only.':
    'Гаралтын формат JSON үед загварт зөвхөн хүчинтэй JSON түлхүүр буцаахыг зааварлаарай.',
  'Select your AI provider, model, and Input Text Expression (e.g. {{ $json.message }}).':
    'AI нийлүүлэгч, загвар болон Оролтын текстийн илэрхийллийг (ж.нь: {{ $json.message }}) сонгоно уу.',
  'List desired JSON field names and types in Schema Instructions.':
    'Бүтцийн заавар хэсэгт авахыг хүссэн JSON талбаруудын нэр, төрлийг бичнэ үү.',
  'Click "Test step" to confirm extracted keys appear cleanly in the Output table.':
    'Ялгасан талбарууд Гаралтын хүснэгтэд зөв гарч байгааг шалгахын тулд "Алхам шалгах" дарна уу.',
  'Point Input Text Expression to the raw text field from your upstream node.':
    'Оролтын текстийн илэрхийллийг өмнөх зангилааны түүхий текст талбар руу чиглүүлнэ үү.',
  'Name Category 1 and Category 2 and add clear keyword descriptions for each.':
    'Ангилал 1 болон Ангилал 2-т нэр өгч, тус бүрийн тодорхой тайлбар бичнэ үү.',
  'Connect downstream actions to the Cat 1, Cat 2, and Other ports on the canvas.':
    'Талбар дээрх Ангилал 1, Ангилал 2 болон Бусад гаралтуудад дараагийн үйлдлүүдээ холбоно уу.',
  'Read incoming array via the `items` variable where each entry has `item.json`.':
    'Ирж буй жагсаалтыг `items` хувьсагчаар унших бөгөөд мөр бүр `item.json` талбартай.',
  'Return an array of `{ json: { ... } }` objects (or plain objects).':
    '`{ json: { ... } }` объектуудын жагсаалт (эсвэл энгийн объект) буцаана уу.',
  'Use "Test step" to verify transformed output shapes.':
    'Хувиргасан гаралтын бүтцийг шалгахын тулд "Алхам шалгах" дээр дарна уу.',
  'Avoid external Node imports; standard JS array/object/JSON APIs are available.':
    'Гадны Node сан импортлохгүй; стандарт JS array/object/JSON функцүүд бэлэн байгаа.',
  'Click Add Field, give it a key name, choose its type (String, Number, Boolean), and bind a value or {{ $json.* }} expression.':
    '"Талбар нэмэх" дарж нэр, төрөл (Текст, Тоо, Тийм/Үгүй) сонгоод утга эсвэл {{ $json.* }} холбоно уу.',
  'Toggle "Keep Only Set Fields" if you want a strict clean payload.':
    'Зөвхөн шинээр тохируулсан талбаруудаа авч үлдэх бол "Зөвхөн тохируулсан талбаруудыг үлдээх"-ийг асаана уу.',
  'Bind Value 1 to the field you want to inspect.': 'Шалгах талбараа Утга 1-д холбоно уу.',
  'Bind Value 1 to an upstream field expression (e.g. {{ $json.amount }}).':
    'Утга 1-д өмнөх талбарын илэрхийлэл (ж.нь: {{ $json.amount }}) оруулна уу.',
  'Choose a comparison condition and Value 2 (if required).':
    'Харьцуулах нөхцөл болон шаардлагатай бол Утга 2-ыг сонгоно уу.',
  'Select comparison operator (equals, greater than, contains, not empty, regex).':
    'Харьцуулах үйлдлээ (тэнцүү, их, агуулсан, хоосон биш, regex) сонгоно уу.',
  'Set Value 2 and wire downstream nodes to both True and False handles.':
    'Утга 2-ыг тохируулаад Үнэн болон Худал гаралтуудад дараагийн зангилаануудыг холбоно уу.',
  'Verify filtered count inside the Output wing.': 'Шүүгдсэн тоог Гаралтын хэсгээс шалгаарай.',
  'Set Expression to Evaluate (e.g. {{ $json.priority }}).':
    'Шалгах илэрхийллээ (ж.нь: {{ $json.priority }}) тохируулна уу.',
  'Enter Case 1 and Case 2 match values.': 'Тохиолдол 1 болон Тохиолдол 2-ын тулгах утгуудыг оруулна уу.',
  'Connect each output handle to its dedicated branch.': 'Гаралт бүрийг тухайн салбарт нь холбоно уу.',
  'Wire two upstream branches into In 1 and In 2 handles on the canvas.':
    'Өмнөх хоёр салбараа талбар дээрх Оролт 1 ба Оролт 2 руу холбоно уу.',
  'Pick Append (concatenate), Merge By Index, or Keep In 1 Only.':
    'Нэмэх, Байрлалаар нэгтгэх эсвэл Зөвхөн Оролт 1-ийг үлдээх горимыг сонгоно уу.',
  'Optionally tag items with their origin branch name.':
    'Хүсвэл бичлэгүүдэд эх салбарынх нь нэрийг шошголож болно.',
  'Enter the property name or nested path holding your array (e.g. data or line_items).':
    'Жагсаалт агуулсан талбарын нэр эсвэл замыг (ж.нь: data эсвэл line_items) оруулна уу.',
  'Downstream nodes will execute once per element.': 'Дараагийн зангилаанууд элемент бүрээр нэг удаа ажиллана.',
  'Specify Destination Array Field (default: records).': 'Хадгалах жагсаалтын талбарын нэр өгнө үү (анхдагч: records).',
  'Connect AI summary or batch email nodes afterward to process the full list once.':
    'Бүрэн жагсаалтыг нэг дор боловсруулахын тулд дараа нь AI хураангуй эсвэл имэйл зангилаа холбоно уу.',
  'Set Batch Size (e.g. 5 or 10 items per batch).': 'Багцын хэмжээгээ (ж.нь: нэг багцад 5 эсвэл 10 бичлэг) тохируулна уу.',
  'Wire "batch" handle for per-batch steps and "done" handle for final summary steps.':
    'Багц бүрийн үйлдлийг "batch", эцсийн дүгнэлтийг "done" гаралт руу холбоно уу.',
  'Connect Branch A and Branch B to independent notification or storage paths.':
    'Салбар A болон Салбар B-г бие даасан мэдэгдэл эсвэл хадгалалтын замд холбоно уу.',
  'List comma-separated required field keys (e.g. id, email, amount).':
    'Заавал байх талбаруудын нэрийг таслалаар тусгаарлан бичнэ үү (ж.нь: id, email, amount).',
  'Wire "valid" output to main processing and "error" output to logging or Slack alerts.':
    '"valid" гаралтыг үндсэн урсгалд, "error" гаралтыг лог эсвэл Slack мэдэгдэлд холбоно уу.',
  'Choose any target workflow from the Target Sub-Workflow dropdown.':
    'Зорилтот дэд урсгал цэсээс дуудах урсгалаа сонгоно уу.',
  'Pass items into this node; the sub-workflow processes them and hands back results.':
    'Энэ зангилаанд өгөгдөл дамжуулахад дэд урсгал боловсруулаад үр дүнг нь буцаана.',
  'Avoid circular loops where Workflow A invokes itself directly or indirectly.':
    'Урсгал өөрийгөө шууд болон шууд бусаар тойрч дуудах давталтаас зайлсхийгээрэй.',
  'Select a Telegram Bot Token credential saved from @BotFather.':
    '@BotFather-аас авч хадгалсан Telegram ботын токен түлхүүрийг сонгоно уу.',
  'Click "Detect Bot & Chats" to discover active chat IDs without manual lookup.':
    'Chat ID-г гараар хайхгүйгээр олохын тулд "Ботын чатуудыг олох" товчийг дарна уу.',
  'Choose Bot DM (Auto-detect latest subscriber) or enter a specific Chat / Channel ID.':
    'Ботын шууд чат (автоматаар илрүүлэх) сонгох эсвэл тодорхой Chat/Channel ID оруулна уу.',
  'Compose Message Text using {{ $json.* }} expressions.':
    '{{ $json.* }} илэрхийлэл ашиглан мессежийн текстээ бичнэ үү.',
  'Select a configured QPay merchant connection (add one via Credentials & Platform Connections).':
    'Тохируулсан QPay мерчант холболтоо сонгоно уу (Түлхүүрүүд хэсгээс нэмнэ).',
  'Bind Amount (MNT) to a positive numeric value or {{ $json.amount }}.':
    'Дүн (MNT) талбарт эерэг тоо эсвэл {{ $json.amount }} холбоно уу.',
  'Enter a concise Payment Description (up to 64 characters) — avoid raw JSON expressions.':
    'Товч төлбөрийн утга (64 тэмдэгт хүртэл) бичнэ үү — түүхий JSON оруулахгүй байх.',
  'Set Unique Payment Reference (e.g. order-1001 or {{ $json.reference }}) for idempotency.':
    'Давхардал үүсгэхгүйн тулд давтагдахгүй гүйлгээний код (ж.нь: order-1001) тохируулна уу.',
  'Connect Verify Payment after checkout to inspect confirmation and settlement status.':
    'Төлбөр баталгаажсан эсэхийг шалгахын тулд дараа нь "Төлбөр баталгаажуулах" зангилаа холбоно уу.',
  'Select your HiPay merchant connection under Credentials & Platform Connections.':
    'Түлхүүрүүд хэсэгт хадгалсан HiPay мерчант холболтоо сонгоно уу.',
  'Provide Amount (MNT), Description, and Unique Payment Reference.':
    'Дүн (MNT), Төлбөрийн утга болон Давтагдахгүй кодыг оруулна уу.',
  'Read the hosted URL from {{ $json.checkout.paymentUrl }} in downstream notification nodes.':
    'Дараагийн мэдэгдлийн зангилаанд төлбөрийн холбоосыг {{ $json.checkout.paymentUrl }}-аас уншина уу.',
  'Choose your Stripe Test or Live merchant connection.':
    'Stripe Туршилтын эсвэл Бодит мерчант холболтоо сонгоно уу.',
  'Pass Amount (USD) cleanly using a number or {{ $json.amount }}.':
    'Дүн (USD) талбарт тоо эсвэл {{ $json.amount }} оруулна уу.',
  'Provide Description and Unique Payment Reference for idempotent retries.':
    'Давхардалгүй ажиллуулахын тулд утга болон давтагдахгүй код оруулна уу.',
  'Verify completion downstream with Verify Payment or Payment Received trigger.':
    'Дараа нь "Төлбөр баталгаажуулах" эсвэл "Төлбөр хүлээн авлаа" триггерээр шалгана уу.',
  'Select your PayPal Sandbox or Live connection.': 'PayPal Туршилтын эсвэл Бодит холболтоо сонгоно уу.',
  'Map Amount (USD), Description (max 64 chars), and Unique Payment Reference.':
    'Дүн (USD), Тайлбар (64 тэмдэгт хүртэл) болон Давтагдахгүй кодыг холбоно уу.',
  'Send {{ $json.checkout.paymentUrl }} to the payer, then use Verify Payment to capture approved orders.':
    'Төлөгчид {{ $json.checkout.paymentUrl }} илгээгээд "Төлбөр баталгаажуулах"-аар төлбөрийг баталгаажуулна уу.',
  'Set your Custom Checkout HTTPS Endpoint, optional Verify URL, Currency (USD/MNT), Auth Header, and API Key.':
    'Тусгай төлбөрийн HTTPS хаяг, сонголтоор шалгах URL, Валют (USD/MNT), Толгой болон API түлхүүрээ тохируулна уу.',
  'Return to this node, select your Custom connection, and bind Amount, Description, and Reference.':
    'Энэ зангилаа руу буцаж тусгай холболтоо сонгоод Дүн, Утга болон Кодоо холбоно уу.',
  'Run "Test step" to inspect the returned checkout ID, payment URL, or QR payload.':
    'Буцаж ирсэн захиалгын ID, төлбөрийн холбоос эсвэл QR-ийг шалгахын тулд "Алхам шалгах" дарна уу.',
  'Bind Checkout Order ID to {{ $json.checkout.id }} from an upstream Payment node.':
    'Төлбөрийн захиалгын ID-г өмнөх зангилааны {{ $json.checkout.id }}-тай холбоно уу.',
  'Click "Test step" to inspect the returned payment object and status ("paid" or "pending").':
    'Төлбөрийн төлөвийг ("paid" эсвэл "pending") шалгахын тулд "Алхам шалгах" дээр дарна уу.',
  'Use an IF node afterwards checking {{ $json.payment.status }} equals "paid" before fulfillment.':
    'Бараа/үйлчилгээ олгохын өмнө IF зангилаагаар {{ $json.payment.status }} нь "paid"-тай тэнцүү эсэхийг шалгаарай.',
  'Enter or bind Checkout Order ID ({{ $json.checkout.id }}).':
    'Захиалгын ID оруулах эсвэл {{ $json.checkout.id }}-тай холбоно уу.',
  'Inspect output fields including status, gateway, mode, and amount.':
    'Гаралтаас төлөв, систем, горим болон дүнгийн талбаруудыг шалгана уу.',
  'Filter by gateway or leave "All gateways" selected to react to any verified payment.':
    'Тодорхой системээр шүүх эсвэл бүх баталгаажсан төлбөрийг авах бол "Бүх төлбөрийн систем"-ийг сонгоно уу.',
  'Optionally narrow to a specific Workspace Merchant Connection.':
    'Хүсвэл зөвхөн тодорхой мерчант холболтоор хязгаарлаж болно.',
  'Publish the workflow so incoming payment confirmations trigger downstream fulfillment.':
    'Төлбөр баталгаажмагц дараагийн үйлдлүүд ажиллахын тулд урсгалаа нийтлээрэй.',
  'Pick a gateway and optional test merchant connection filter.':
    'Төлбөрийн систем болон туршилтын мерчант шүүлтүүр сонгоно уу.',
  'Publish or run test checkouts to verify fulfillment branches safely before going live.':
    'Бодит горимд шилжихээс өмнө туршилтын төлбөр хийж урсгалын салбаруудаа аюулгүй шалгаарай.',

  // Credential error messages
  'Requires a QPay Merchant connection configured in Credentials & Platform Connections.':
    'Түлхүүрүүд хэсэгт тохируулсан QPay мерчант холболт шаардлагатай.',
  'Requires HiPay Entity ID, Token, and Checkout URL.': 'HiPay Entity ID, Токен болон Checkout URL шаардлагатай.',
  'Requires PayPal Client ID and Client Secret in Workspace Payment Connections.':
    'Урсгалын төлбөрийн холболтод PayPal Client ID болон Client Secret шаардлагатай.',
  'Requires Stripe Secret Key + Publishable Key saved under Workspace Payment Connections.':
    'Урсгалын төлбөрийн холболтод Stripe Secret Key болон Publishable Key шаардлагатай.',
  'Requires a Telegram Bot Token saved as a Bearer Token credential.':
    'Bearer Token хэлбэрээр хадгалсан Telegram Bot Token шаардлагатай.',
  'Select a Telegram Bot Token credential first.': 'Эхлээд Telegram Bot Token түлхүүр сонгоно уу.',
  'Select a Telegram Bot Token credential.': 'Telegram Bot Token түлхүүр сонгоно уу.',
  'Select a Google OAuth Bearer Token credential.': 'Google OAuth Bearer Token түлхүүр сонгоно уу.',
  'Select a HubSpot Private App Token credential.': 'HubSpot Private App Token түлхүүр сонгоно уу.',
  'Select a Jira Cloud Basic Auth credential (Email + API Token).': 'Jira Cloud Basic Auth түлхүүр (Имэйл + API токен) сонгоно уу.',
  'Select a Linear API Key credential.': 'Linear API Key түлхүүр сонгоно уу.',
  'Select a Notion Integration Token credential.': 'Notion Integration Token түлхүүр сонгоно уу.',
  'Select a Resend API Key credential.': 'Resend API Key түлхүүр сонгоно уу.',
  'Select a SendGrid API Key credential.': 'SendGrid API Key түлхүүр сонгоно уу.',
  'Select a Shopify Admin Access Token credential.': 'Shopify Admin Access Token түлхүүр сонгоно уу.',
  'Select a Stripe Secret Key credential.': 'Stripe Secret Key түлхүүр сонгоно уу.',
  'Select a Trello credential (API Key as Username + Token as Secret).': 'Trello түлхүүр (API Key + Token) сонгоно уу.',
  'Select a Twilio Basic Auth credential (Account SID + Auth Token).': 'Twilio Basic Auth түлхүүр (Account SID + Auth Token) сонгоно уу.',
  'Select a WhatsApp Cloud API Bearer Token credential.': 'WhatsApp Cloud API Bearer Token түлхүүр сонгоно уу.',
  'Select a Zendesk credential (email/token Basic Auth or Bearer token).': 'Zendesk түлхүүр сонгоно уу.',
  'Select an Airtable Personal Access Token credential.': 'Airtable Personal Access Token түлхүүр сонгоно уу.',
  'Select an Asana Personal Access Token credential.': 'Asana Personal Access Token түлхүүр сонгоно уу.',
  'Select any saved Bearer, Header, or Basic credential from Credentials.': 'Түлхүүрүүд хэсгээс хадгалсан түлхүүр сонгоно уу.',
  'Select a target workflow in Execute Sub-Workflow parameters.': 'Дэд урсгалын тохиргооноос зорилтот урсгал сонгоно уу.',
  'Select your payment connection': 'Төлбөрийн холболтоо сонгоно уу',
  'Creating a GitHub issue requires a GitHub Personal Access Token credential.':
    'GitHub асуудал үүсгэхийн тулд GitHub Personal Access Token шаардлагатай.',
  'Creating a GitLab issue requires a GitLab Access Token credential.':
    'GitLab асуудал үүсгэхийн тулд GitLab Access Token шаардлагатай.',
  'Provide a Discord Webhook URL in the node parameters.': 'Зангилааны тохиргоонд Discord Webhook URL оруулна уу.',
  'Provide a Slack Bot Token credential or an Incoming Webhook URL.': 'Slack Bot Token эсвэл Incoming Webhook URL оруулна уу.',
  'Microsoft Teams Webhook URL is required.': 'Microsoft Teams Webhook URL шаардлагатай.',
  'Recipient WhatsApp phone number is required.': 'Хүлээн авагчийн WhatsApp дугаар шаардлагатай.',
  'WhatsApp Phone Number ID is required.': 'WhatsApp утасны дугаарын ID шаардлагатай.',
  'Resend requires both From and To email addresses.': 'Resend нь илгээгч болон хүлээн авагчийн имэйл хоёуланг нь шаардана.',
  'Twilio Account SID is required (either in node or credential username).': 'Twilio Account SID шаардлагатай.',
  'Twilio From and To phone numbers are required.': 'Twilio илгээх болон хүлээн авах дугаар шаардлагатай.',
  'Asana Project ID is required.': 'Asana төслийн ID шаардлагатай.',
  'GitLab Project Path (e.g. group/repo) or ID is required.': 'GitLab төслийн зам эсвэл ID шаардлагатай.',
  'Trello List ID is required.': 'Trello жагсаалтын ID шаардлагатай.',
  'Trello requires both API Key (Username) and API Token (Secret Value).': 'Trello нь API Key болон API Token хоёуланг нь шаардана.',
  'Zendesk subdomain is required.': 'Zendesk дэд домэйн шаардлагатай.',
  'Shopify store domain is required.': 'Shopify дэлгүүрийн домэйн шаардлагатай.',
  'Spreadsheet ID is required.': 'Хүснэгтийн ID шаардлагатай.',
  'Description must be 1 to 64 characters.': 'Тайлбар 1-ээс 64 тэмдэгт байх ёстой.',
  'Endpoint URL must use HTTPS (private/localhost addresses are blocked).':
    'Endpoint URL нь заавал HTTPS байх ёстой (дотоод/localhost хаяг хаалттай).',
  'JavaScript Code nodes are currently disabled by the Super Admin.':
    'JavaScript Code зангилааг Супер Админ идэвхгүй болгосон байна.',
  'Invalid syntax': 'Бичиглэлийн алдаа',
  'Invalid verification code. Please try again.': 'Баталгаажуулах код буруу байна. Дахин оролдоно уу.',
  'Invalid workflow JSON: missing nodes or edges array.': 'Буруу урсгалын JSON: nodes эсвэл edges жагсаалт дутуу байна.',
  'Failed to query Telegram Bot API.': 'Telegram Bot API руу хандаж чадсангүй.',
  'Missing required fields': 'Шаардлагатай талбарууд дутуу байна',
  'Network error while updating plan.': 'Багц шинэчлэхэд сүлжээний алдаа гарлаа.',
  'The gateway did not return a payable checkout.': 'Төлбөрийн систем төлбөрийн холбоос буцаасангүй.',
  'The server returned an HTML page instead of JSON. Please wait a moment and try again.':
    'Сервер JSON-ийн оронд HTML хуудас буцаалаа. Түр хүлээгээд дахин оролдоно уу.',

  // Template descriptions & AI prompt examples
  'Fetches live users from JSONPlaceholder, normalizes fields in JS, and routes Priority vs Standard accounts.':
    'JSONPlaceholder-аас хэрэглэгчдийг татаж JS-ээр цэгцлэн Тэргүүлэх болон Энгийн бүртгэлээр салаална.',
  'Fetches live users from JSONPlaceholder, normalizes fields in JS, and routes VIP accounts vs standard accounts.':
    'JSONPlaceholder-аас хэрэглэгчдийг татаж JS-ээр цэгцлэн VIP болон энгийн бүртгэлээр салаална.',
  'Classifies incoming support tickets into Billing, Technical, or General branches and generates an engineering triage draft.':
    'Ирсэн тусламжийн хүсэлтүүдийг Төлбөр, Техникийн эсвэл Ерөнхий ангилалд хувааж хариуны ноорог бэлдэнэ.',
  'Classifies support tickets with Gemini 4 Hydrogen and routes to specialized queues.':
    'Gemini 4 Hydrogen ашиглан тусламжийн хүсэлтүүдийг ангилж холбогдох дараалалд хуваарилна.',
  'Uses Gemini 4 Hydrogen to classify incoming support tickets into Billing, Technical, or General queues and draft instant replies.':
    'Gemini 4 Hydrogen-оор тусламжийн хүсэлтийг Төлбөр, Техникийн, Ерөнхий дараалалд хувааж шууд хариу бичнэ.',
  'Extracts company, urgency, and action items from raw inbound notes into structured JSON ready for HubSpot CRM.':
    'Түүхий тэмдэглэлээс компани, яаралтай байдал, хийх үйлдлийг ялгаж HubSpot CRM-д бэлэн JSON болгоно.',
  'Extracts structured JSON fields from inbound inquiry emails and prepares CRM sync.':
    'Ирсэн лавлагааны имэйлээс бүтэцлэгдсэн JSON талбар ялгаж CRM синк хийхэд бэлдэнэ.',
  'Fans out incoming customer feedback to two parallel AI tasks (sentiment + action items) and merges results back together.':
    'Хэрэглэгчийн саналыг зэрэгцээ хоёр AI даалгавар (хандлага + хийх алхам) руу илгээж үр дүнг нэгтгэнэ.',
  'Runs sentiment analysis and action-item extraction in parallel before merging.':
    'Хандлагын шинжилгээ болон хийх алхам ялгалтыг зэрэгцүүлэн гүйцэтгэж нэгтгэнэ.',
  'Fetches contacts in bulk, splits them into controlled batches, enriches priority scores in JavaScript, and syncs to HubSpot.':
    'Олон харилцагчийг багцлан хувааж, JavaScript-ээр оноо бодоод HubSpot руу синк хийнэ.',
  'Processes contact batches with controlled Loop Over Items iteration.':
    'Харилцагчдын багцыг давталтаар хяналттай боловсруулна.',
  'Validates incoming webhook payloads for required fields, routes valid records forward, and alerts your Telegram Bot on malformed inputs.':
    'Webhook өгөгдлийн шаардлагатай талбаруудыг шалгаж, зөв бичлэгийг дамжуулж буруу үед Telegram бот руу мэдэгдэнэ.',
  'Separates valid webhook payloads from malformed items using Try / Error Guard.':
    'Алдааны хамгаалалтаар зөв болон буруу webhook өгөгдлийг тусгаарлана.',
  'Fetches live GitHub repository metadata and generates a daily executive status brief via Gemini 4 Hydrogen.':
    'GitHub репозиторын мэдээллийг татаж Gemini 4 Hydrogen-оор өдрийн товч тайлан үүсгэнэ.',
  'Fetches live repository metadata via the GitHub connector and generates an executive engineering brief with Gemini 4 Hydrogen.':
    'GitHub холбогчоор репозиторын мэдээлэл татаж Gemini 4 Hydrogen-оор инженерийн тайлан бэлдэнэ.',
  'Polls GitHub repository health and summarizes activity with Gemini.':
    'GitHub репозиторын төлөвийг шалгаж Gemini-ээр идэвхжлийг хураангуйлна.',
  'Fetches open repository issues from GitHub, summarizes severity with AI, and dispatches updates to Slack.':
    'GitHub-ийн нээлттэй асуудлуудыг татаж AI-аар хураангуйлаад Slack руу илгээнэ.',
  'Syncs open GitHub issues with AI triage summaries to Slack.':
    'GitHub нээлттэй асуудлуудыг AI дүгнэлттэйгээр Slack руу дамжуулна.',
  'Inspect GitLab merge requests on schedule, summarize highlights with AI, and post an update card to Microsoft Teams.':
    'Хуваариар GitLab merge хүсэлтүүдийг шалгаж AI-аар хураангуйлан Microsoft Teams руу карт илгээнэ.',
  'Polls recent Shopify store orders, notifies your Telegram Bot DM directly, and appends new rows to Google Sheets.':
    'Shopify дэлгүүрийн шинэ захиалгуудыг шалгаж Telegram бот руу мэдэгдээд Google Sheets-д мөр нэмнэ.',
  'Streams Shopify orders into Telegram Bot DMs and Google Sheets.':
    'Shopify захиалгыг Telegram бот болон Google Sheets рүү дамжуулна.',
  'Filter urgent customer support tickets, notify on-call responders via WhatsApp Business, and file an engineering issue in Jira Cloud.':
    'Яаралтай тусламжийн хүсэлтийг шүүж WhatsApp Business-ээр мэдэгдэн Jira Cloud дээр асуудал үүсгэнэ.',
  'Polls Airtable CRM records on schedule, bundles them into a digest with Gemini 4 Hydrogen, and posts a team update to Slack.':
    'Airtable CRM бичлэгүүдийг хуваариар татаж Gemini 4 Hydrogen-оор хураангуйлан Slack руу илгээнэ.',
  'Polls a news/API feed on schedule, condenses updates with Gemini 4 Hydrogen, and broadcasts to Discord and Telegram.':
    'Мэдээний API сувгийг хуваариар татаж Gemini 4 Hydrogen-оор хураангуйлан Discord, Telegram руу түгээнэ.',
  'Automated daily digest summarized by AI and broadcast to Discord and Telegram.':
    'AI-аар хураангуйлсан өдрийн тоймыг Discord болон Telegram руу түгээнэ.',
  'Fetches external records, enriches fields, and pushes structured entries into Notion databases and Airtable bases.':
    'Гадны өгөгдлийг татаж баяжуулан Notion болон Airtable сан руу бүртгэнэ.',
  'Synchronizes API records into Notion and Airtable.': 'API бичлэгүүдийг Notion болон Airtable руу синк хийнэ.',
  'Listens for Stripe payment webhooks, checks high-value thresholds, drafts a personalized receipt, and emails via SendGrid.':
    'Stripe төлбөрийн webhook хүлээн авч, өндөр дүнтэй төлбөрт баримт бэлдэн SendGrid-ээр имэйл илгээнэ.',
  'Automates high-value payment alerts and personalized SendGrid thank-you emails.':
    'Өндөр дүнтэй төлбөрийн мэдэгдэл болон SendGrid талархлын имэйлийг автоматжуулна.',
  'Runs continuously on the server every 15 seconds once published while signed in.':
    'Нэвтэрсэн үед нийтэлмэгц сервер дээр 15 секунд тутам тасралтгүй ажиллана.',
  'Record a timestamped scheduler check every hour after publishing. The workflow needs no external API.':
    'Нийтэлсний дараа цаг тутам хугацааны тэмдэглэгээ бүртгэнэ. Гадны API шаардахгүй.',
  'Keep overdue invoices and calculate the remaining balance from sample invoice data.':
    'Хугацаа хэтэрсэн нэхэмжлэхүүдийг шүүж үлдэгдэл дүнг тооцоолно.',
  'Filter sample stock records below the reorder point and prepare purchase quantities.':
    'Захиалгын доод хязгаараас буурсан барааны үлдэгдлийг шүүж захиалгын тоог тооцоолно.',
  'Clean and deduplicate contacts': 'Харилцагчдыг цэвэрлэж давхардлыг арилгах',
  'Inventory Reorder Queue': 'Барааны нөхөн захиалгын дараалал',
  'Invoice Aging Report': 'Нэхэмжлэхийн хугацааны тайлан',
  'Multi-Channel AI Digest Broadcast': 'Олон сувгийн AI тойм түгээлт',
  'Support Triage with AI Classifier': 'AI ангилагчтай тусламжийн хуваарилалт',
  'Receive an incoming order webhook, extract customer name, amount and reference, create a QPay QR invoice with a short description, verify payment status, and send a Telegram notification.':
    'Захиалгын webhook хүлээн авч харилцагчийн нэр, дүн, кодыг ялгаад QPay QR нэхэмжлэх үүсгэж төлбөрийг шалган Telegram мэдэгдэл илгээх.',
  'Listen on a webhook for customer support messages, classify urgency and topic into billing vs technical using AI Text Classifier, and route technical issues to Slack while billing tickets log to Notion.':
    'Хэрэглэгчийн хүсэлтийг webhook-ээр авч AI ангилагчаар төлбөр болон техникийн гэж ангилаад техникийн асуудлыг Slack руу, төлбөрийн асуудлыг Notion руу бүртгэх.',
  'Run every 6 hours on a schedule, fetch recent Shopify orders, summarize revenue and top items with AI Text, and send an executive email via Resend.':
    '6 цаг тутам хуваариар ажиллаж Shopify-ийн сүүлийн захиалгуудыг татан AI-аар орлого, шилдэг барааг хураангуйлаад Resend-ээр имэйл илгээх.',
  'Start with a manual trigger, list recent Stripe invoices, filter unpaid records, validate email fields with Try / Error Guard, and create or sync contacts in HubSpot CRM.':
    'Гар триггерээр эхэлж Stripe-ийн сүүлийн нэхэмжлэхүүдийг татан төлөгдөөгүйг шүүж, имэйлийг шалгаад HubSpot CRM руу харилцагч үүсгэх.',
  'Review node configuration fields above.': 'Дээрх зангилааны тохиргооны талбаруудыг шалгана уу.',
  'Click "Test Workflow" to fetch live users, enrich domains in JavaScript, and split accounts into Priority vs Standard tiers.':
    'Хэрэглэгчдийг татаж JS-ээр баяжуулан Тэргүүлэх ба Энгийн зэрэглэлд хуваахын тулд "Урсгал шалгах" дарна уу.',
  'and expects': 'болон дараах бүтцийг хүлээнэ:',
  'and mode': 'болон горим',
  'with status': 'төлөвтэй',
  '· Sandbox': '· Туршилт',
  '· Support': '· Тусламж',
  'registered phone': 'бүртгэлтэй утас',
  'e.g. 123456789 or @channel': 'ж.нь: 123456789 эсвэл @channel',
  '•••••••• (saved)': '•••••••• (хадгалсан)',
  '•••••••••••• (saved in .env)': '•••••••••••• (.env-д хадгалсан)',

  // All-country settlement currency
  'Settlement currency (All countries · ISO 4217)': 'Тооцооны валют (Бүх улс · ISO 4217)',
  'Featured currencies': 'Түгээмэл валютууд',
  'All countries (ISO 4217)': 'Бүх улс орнууд (ISO 4217)',

  // Multi-model Free AI Usage waterfall, exhaustion notice & API Credential prompt
  'Free AI Usage': 'Үнэгүй AI хэрэглээ',
  'Limit reached': 'Хязгаар дууссан',
  'All free models exhausted': 'Бүх үнэгүй AI моделийн лимит дууссан',
  'Auto multi-AI pool': 'Олон AI автомат сан',
  'Auto Free-Tier AI Pool (All Free Models)': 'Автомат үнэгүй AI сан (Бүх үнэгүй модел)',
  'Auto Free-Tier AI Pool': 'Автомат үнэгүй AI сан',
  'Auto Free-Tier AI Pool Active': 'Автомат үнэгүй AI сан идэвхтэй',
  'Auto-switch across free models': 'Үнэгүй модел хооронд автоматаар шилжинэ',
  'Automatic waterfall across all daily free-tier AI models':
    'Бүх хиймэл оюуны өдрийн үнэгүй лимитээр автоматаар ээлжлэн ажиллана',
  'Automatically rotates across all daily free-tier AI models (Gemini, Groq, OpenRouter, Mistral, Cerebras, Cohere) or runs with your own API Credential.':
    'Бүх хиймэл оюуны өдрийн үнэгүй лимитээр (Gemini, Groq, OpenRouter, Mistral, Cerebras, Cohere) автоматаар шилжин ажиллах эсвэл өөрийн API түлхүүрээр ажиллана.',
  'Multi-AI Free Pool Active': 'Олон AI үнэгүй сан идэвхтэй',
  'Free-Tier Auto Fallback Ready': 'Үнэгүй автомат шилжилт бэлэн',
  'Free pool exhausted': 'Үнэгүй лимит дууссан',
  'Current model:': 'Идэвхтэй модел:',
  'Configure': 'Тохируулах',
  'Configure API Credential': 'API түлхүүр тохируулах',
  'Add own API Credential': 'Өөрийн API түлхүүр нэмэх',
  'Show free-tier AI models': 'Үнэгүй AI моделиудыг харах',
  'All daily free-tier AI limits are reached. If you agree, please enter your own API Credential to continue.':
    'Бүх хиймэл оюуны өдрийн үнэгүй лимит дууссан байна. Та зөвшөөрвөл үргэлжлүүлэхийн тулд өөрийн API түлхүүрийг оруулна уу.',
  'Every free-tier AI model has reached its daily quota. If you agree, please enter your own API Credential to continue generating workflows immediately.':
    'Бүх хиймэл оюуны өдрийн үнэгүй лимит дууссан байна. Та зөвшөөрвөл урсгал үүсгэлтийг шууд үргэлжлүүлэхийн тулд өөрийн API түлхүүрийг оруулна уу.',
  'Uses free-tier pool or your saved API key': 'Үнэгүй AI сан эсвэл хадгалсан API түлхүүр ашиглана',
  'No key': 'Түлхүүргүй',
  'Full': 'Дууссан',

  // Super Admin Support Inbox Email Forwarding (SMTP)
  'Support Inbox Email Forwarding (Super Admin)': 'Тусламжийн хайрцгийн имэйл дамжуулалт (Супер Админ)',
  'Automatically forward new Support Inbox tickets and customer replies directly to Super Admin email address(es) via SMTP.':
    'Тусламжийн хайрцагт ирсэн шинэ хүсэлт болон хэрэглэгчийн хариултыг SMTP-ээр Супер Админы имэйл рүү автоматаар илгээнэ.',
  'Enable Support Inbox Email Forwarding': 'Тусламжийн имэйл дамжуулалт идэвхжүүлэх',
  'Super Admin Recipient Email(s) (comma-separated)': 'Хүлээн авах Супер Админы имэйл(үүд) (таслалаар тусгаарлана)',
  'Notify on new ticket': 'Шинэ хүсэлт ирэхэд мэдэгдэх',
  'Notify on customer reply': 'Хэрэглэгч хариу бичихэд мэдэгдэх',
  'SMTP Server Configuration': 'SMTP серверийн тохиргоо',
  'SMTP Password saved': 'SMTP нууц үг хадгалагдсан',
  'Password required': 'Нууц үг шаардлагатай',
  'SMTP Host': 'SMTP хаяг (Host)',
  'SMTP Port': 'SMTP порт',
  'SMTP Username': 'SMTP хэрэглэгчийн нэр',
  'SMTP Password': 'SMTP нууц үг',
  'From Email': 'Илгээгчийн имэйл',
  'From Sender Name': 'Илгээгчийн нэр',
  'Use SSL/TLS (465)': 'SSL/TLS ашиглах (465)',
  'Send Test Email': 'Туршилтын имэйл илгээх',
  'Save Email': 'Имэйл хадгалах',
  'Support Inbox email forwarding settings saved.': 'Тусламжийн имэйл дамжуулалтын тохиргоо хадгалагдлаа.',
  'Test Support Inbox email sent.': 'Туршилтын имэйл амжилттай илгээгдлээ.',
  '•••••••• (saved on server)': '•••••••• (серверт хадгалагдсан)',
  'App password or SMTP password': 'Апп нууц үг эсвэл SMTP нууц үг',

  // Light & Dark Mode Brand Logo Uploader
  'Brand Logo (Light & Dark Mode)': 'Брэндийн лого (Цайвар ба Бараан горим)',
  'Upload separate logos for light and dark themes (PNG / JPG / WEBP, max 400 KB). Automatically switches with the active theme.':
    'Цайвар болон бараан горимд тусдаа лого оруулна уу (PNG / JPG / WEBP, дээд тал нь 400 KB). Горим солигдоход лого автоматаар солигдоно.',
  'Light Mode Logo': 'Цайвар горимын лого',
  'Dark Mode Logo': 'Бараан горимын лого',
  'Shown on light backgrounds': 'Цайвар дэвсгэр дээр харагдана',
  'Shown on dark backgrounds': 'Бараан дэвсгэр дээр харагдана',
  'Drop or click to upload': 'Чирж оруулах эсвэл дарж байршуулах',
  'https://... or upload logo': 'https://... эсвэл лого байршуулах',
};

