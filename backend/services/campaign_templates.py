"""Ready-made campaigns. Every clinic gets them once, as drafts that send nothing until activated."""
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from models import Campaign
from campaign_models import CampaignDetails, now
from services import messaging_billing as money

VERSION = 1


def _days(field, newest, oldest):
    return [(field, 'greater_equal', newest), (field, 'less_equal', oldest)]


# Text messages must fit one paid unit (134 characters) together with the 64-character unsubscribe link.
TEMPLATES = [
    {'key': 'exam_due', 'filters': _days('last_exam_days', 730, 1460), 'month': None, 'repeat_days': 365,
     'he': {'name': 'הגיע הזמן לבדיקת ראייה', 'subject': '{first_name}, הגיע הזמן לבדיקת ראייה',
            'sms': '{first_name}, עברו שנתיים מהבדיקה. נקבע תור? {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nעברו כשנתיים מבדיקת הראייה האחרונה שלך אצלנו. הראייה משתנה בהדרגה, ולא תמיד שמים לב.\n\nנשמח לקבוע לך בדיקה במועד שנוח לך. אפשר להתקשר אלינו: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Time for an eye exam', 'subject': '{first_name}, it is time for an eye exam',
            'sms': '{first_name}, time for your eye exam. {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nIt has been about two years since your last eye exam with us. Vision changes gradually, and it is easy to miss.\n\nWe would be happy to book an exam at a time that suits you. Call us: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Examen de vue à refaire', 'subject': '{first_name}, il est temps de contrôler votre vue',
            'sms': '{first_name}, votre examen de vue est dû. {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nVotre dernier examen de vue chez nous remonte à environ deux ans. La vue évolue peu à peu, souvent sans que l’on s’en aperçoive.\n\nNous serons heureux de fixer un rendez-vous au moment qui vous convient. Appelez-nous : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'exam_no_order', 'filters': [('exam_without_order', 'equals', 'true'), *_days('last_exam_days', 14, 365)], 'month': None, 'repeat_days': 365,
     'he': {'name': 'נבדקו ולא הזמינו', 'subject': 'המשקפיים החדשים שלך מחכים לבחירה',
            'sms': '{first_name}, נשמח לעזור לבחור משקפיים. {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nנבדקת אצלנו לאחרונה, והמרשם שלך שמור במערכת.\n\nאם עוד לא מצאת את המשקפיים המתאימים, נשמח לעזור לך לבחור מסגרת ועדשות. אפשר לקפוץ אלינו או להתקשר: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Examined but did not order', 'subject': 'Let us help you choose your new glasses',
            'sms': '{first_name}, let us help you pick glasses. {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nYou had an eye exam with us recently, and we have your prescription on file.\n\nIf you have not found the right glasses yet, we would be glad to help you choose a frame and lenses. Drop by or call us: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Examen fait, sans commande', 'subject': 'Choisissons ensemble vos nouvelles lunettes',
            'sms': '{first_name}, trouvons vos lunettes ensemble. {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nVous avez récemment passé un examen de vue chez nous, et votre ordonnance est dans votre dossier.\n\nSi vous n’avez pas encore trouvé vos lunettes, nous vous aiderons volontiers à choisir une monture et des verres. Passez nous voir ou appelez-nous : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'contact_lenses', 'filters': _days('last_contact_lens_order_days', 150, 540), 'month': None, 'repeat_days': 180,
     'he': {'name': 'חידוש עדשות מגע', 'subject': 'נגמרות העדשות? נזמין לך חדשות',
            'sms': '{first_name}, להזמין לך עדשות מגע חדשות? {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nלפי הרישום שלנו, מלאי עדשות המגע שלך עומד להיגמר.\n\nאפשר להזמין מחדש בשיחה קצרה: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Contact lens renewal', 'subject': 'Running low on contact lenses?',
            'sms': '{first_name}, reorder your contact lenses? {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nAccording to our records, your contact lenses should be running out soon.\n\nReordering takes one short call: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Renouvellement des lentilles', 'subject': 'Bientôt à court de lentilles ?',
            'sms': '{first_name}, renouveler vos lentilles ? {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nD’après votre dossier, votre stock de lentilles touche à sa fin.\n\nUn simple appel suffit pour les renouveler : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'new_glasses', 'filters': _days('last_order_days', 730, 1460), 'month': None, 'repeat_days': 365,
     'he': {'name': 'הגיע הזמן למשקפיים חדשים', 'subject': '{first_name}, אולי הגיע הזמן למשקפיים חדשים?',
            'sms': '{first_name}, הגיעו מסגרות חדשות! {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nהמשקפיים האחרונים שהזמנת אצלנו כבר בני שנתיים לפחות. זה זמן טוב לבדוק שהמספר עדיין מתאים ולראות מסגרות חדשות.\n\nנשמח לראותך. לתיאום: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Time for new glasses', 'subject': '{first_name}, time for new glasses?',
            'sms': '{first_name}, our new frames are in! {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nThe last glasses you ordered from us are at least two years old. It is a good time to check that the prescription still fits and to see new frames.\n\nWe would love to see you. To book: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'De nouvelles lunettes', 'subject': '{first_name}, et si vous changiez de lunettes ?',
            'sms': '{first_name}, nos nouvelles montures sont là ! {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nVos dernières lunettes commandées chez nous ont au moins deux ans. C’est le bon moment pour vérifier votre correction et découvrir de nouvelles montures.\n\nAu plaisir de vous voir. Pour prendre rendez-vous : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'children', 'filters': [('age', 'less_than', 18), *_days('last_exam_days', 365, 730)], 'month': 8, 'repeat_days': 300,
     'he': {'name': 'בדיקה שנתית לילדים', 'subject': 'בדיקת ראייה ל{first_name} לפני תחילת הלימודים',
            'sms': 'בדיקת ראייה ל{first_name} לפני הלימודים? {clinic_name} {clinic_phone}',
            'email': 'שלום,\n\nעברה שנה מבדיקת הראייה האחרונה של {first_name}. אצל ילדים המספר משתנה מהר, ובדיקה לפני תחילת הלימודים עוזרת לראות היטב את הלוח.\n\nנשמח לקבוע תור: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Yearly exam for children', 'subject': 'An eye exam for {first_name} before school starts',
            'sms': 'An eye exam for {first_name} before school? {clinic_name} {clinic_phone}',
            'email': 'Hello,\n\nIt has been a year since {first_name}’s last eye exam. Children’s prescriptions change quickly, and an exam before school starts helps them see the board clearly.\n\nWe would be happy to book a visit: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Examen annuel des enfants', 'subject': 'Un examen de vue pour {first_name} avant la rentrée',
            'sms': 'La vue de {first_name} avant la rentrée ? {clinic_name} {clinic_phone}',
            'email': 'Bonjour,\n\nLe dernier examen de vue de {first_name} remonte à un an. Chez l’enfant, la correction évolue vite : un contrôle avant la rentrée aide à bien voir le tableau.\n\nPour prendre rendez-vous : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'miss_you', 'filters': _days('last_activity_days', 1460, 2555), 'month': None, 'once': True,
     'he': {'name': 'התגעגענו', 'subject': '{first_name}, מזמן לא התראינו',
            'sms': '{first_name}, מזמן לא התראינו! {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nעברו כמה שנים מאז הביקור האחרון שלך אצלנו, ונשמח לראותך שוב.\n\nזו הזדמנות לבדיקת ראייה ולהצצה במסגרות החדשות. לתיאום: {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'We miss you', 'subject': '{first_name}, it has been a while',
            'sms': '{first_name}, it has been a while! {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nIt has been a few years since your last visit, and we would love to see you again.\n\nIt is a good chance for an eye exam and a look at our new frames. To book: {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Vous nous manquez', 'subject': '{first_name}, cela fait longtemps',
            'sms': '{first_name}, cela fait longtemps ! {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nVotre dernière visite remonte à quelques années, et nous serions ravis de vous revoir.\n\nC’est l’occasion de contrôler votre vue et de découvrir nos nouvelles montures. Pour prendre rendez-vous : {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
    {'key': 'birthday', 'filters': [('birthday_this_month', 'equals', 'true'), ('last_activity_days', 'less_equal', 1460)], 'month': None, 'repeat_days': 300,
     'he': {'name': 'יום הולדת', 'subject': 'מזל טוב, {first_name}!',
            'sms': 'מזל טוב ליום ההולדת, {first_name}! {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nכל הצוות מאחל לך יום הולדת שמח!\n\nנשמח לראותך אצלנו החודש. {clinic_phone}\n\nמזל טוב,\n{clinic_name}'},
     'en': {'name': 'Birthday', 'subject': 'Happy birthday, {first_name}!',
            'sms': 'Happy birthday, {first_name}! {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nThe whole team wishes you a happy birthday!\n\nWe would love to see you this month. {clinic_phone}\n\nBest wishes,\n{clinic_name}'},
     'fr': {'name': 'Anniversaire', 'subject': 'Joyeux anniversaire, {first_name} !',
            'sms': 'Joyeux anniversaire, {first_name} ! {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nToute l’équipe vous souhaite un joyeux anniversaire !\n\nAu plaisir de vous voir ce mois-ci. {clinic_phone}\n\nBien à vous,\n{clinic_name}'}},
    {'key': 'summer', 'filters': [], 'month': 5, 'repeat_days': 300,
     'he': {'name': 'משקפי שמש לקיץ', 'subject': 'הקיץ כבר כאן. גם משקפי השמש החדשים',
            'sms': 'משקפי השמש לקיץ הגיעו! {clinic_name} {clinic_phone}',
            'email': 'שלום {first_name},\n\nקולקציית משקפי השמש לקיץ הגיעה, וגם משקפי שמש עם המספר שלך.\n\nנשמח לראותך אצלנו. {clinic_phone}\n\nלהתראות,\n{clinic_name}'},
     'en': {'name': 'Summer sunglasses', 'subject': 'Summer is here, and so are our new sunglasses',
            'sms': 'Our summer sunglasses are here! {clinic_name} {clinic_phone}',
            'email': 'Hello {first_name},\n\nOur summer sunglasses have arrived, including sunglasses with your prescription.\n\nWe would love to see you. {clinic_phone}\n\nSee you soon,\n{clinic_name}'},
     'fr': {'name': 'Solaires d’été', 'subject': 'L’été est là, nos nouvelles solaires aussi',
            'sms': 'Nos solaires d’été sont arrivées ! {clinic_name} {clinic_phone}',
            'email': 'Bonjour {first_name},\n\nNotre collection de lunettes de soleil est arrivée, y compris à votre vue.\n\nAu plaisir de vous voir. {clinic_phone}\n\nÀ bientôt,\n{clinic_name}'}},
]


def suggested_schedule(template, timezone):
    """First suggested send: a weekday morning, at least a day from now."""
    today = now().astimezone(ZoneInfo(timezone)).replace(hour=10, minute=0, second=0, microsecond=0, tzinfo=None)
    start = today + timedelta(days=1)
    if template['month']:
        start = datetime(today.year, template['month'], 3, 10)
        if start <= today + timedelta(days=1): start = start.replace(year=today.year + 1)
    while start.weekday() in (4, 5): start += timedelta(days=1)
    return {'kind': 'yearly' if template['month'] else 'monthly', 'start': start.isoformat(timespec='minutes'), 'timezone': timezone}


def seed(db, clinic_ids, locale):
    """Create missing ready-made campaigns. A clinic that deleted one does not get it back."""
    locale = locale if locale in ('he', 'en', 'fr') else 'he'
    created = False
    for clinic_id in sorted(clinic_ids):
        config = money.clinic_settings(db, clinic_id)
        if config.templates_version >= VERSION: continue
        # The company lock serializes two people opening the page at once.
        money.account(db, config.company_id)
        db.refresh(config, with_for_update=True)
        if config.templates_version >= VERSION: continue
        for template in reversed(TEMPLATES):  # The list shows the newest first.
            text = template[locale]
            campaign = Campaign(clinic_id=clinic_id, name=text['name'], active=False,
                filters=json.dumps([{'id': str(i), 'field': field, 'operator': operator, 'value': str(value), 'logic': 'AND'}
                    for i, (field, operator, value) in enumerate(template['filters'])]),
                sms_enabled=True, sms_content=text['sms'], email_enabled=False, email_content=text['email'],
                execute_once_per_client=bool(template.get('once')))
            db.add(campaign)
            db.flush()
            db.add(CampaignDetails(campaign_id=campaign.id, revision=1, subject=text['subject'], locale=locale,
                all_clients=not template['filters'], status='draft', schedule=suggested_schedule(template, config.timezone),
                template_key=template['key'], repeat_days=template.get('repeat_days')))
        config.templates_version = VERSION
        created = True
        db.flush()
    return created
