import type { Language } from "../domain.js";

export function detectLanguage(text: string, preferred?: string | null): Language {
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta";
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  if (/\b(haan|nahi|kal|parso|bhaiya|bhej|chahiye|ghar|paas|galat|karo|shaam|subah|dopahar|sahi|wapas|bhejna|jagah|badalna|badalni|badlo|karna|karni)\b/i.test(text)) return "hinglish";
  if (/\b(tomorrow|today|deliver|delivery|morning|evening|afternoon|yes|please|cancel|return|address|confirm)\b/i.test(text)) return "en";
  return preferred === "ta" || preferred === "hi" || preferred === "hinglish" ? preferred : "en";
}

export const yesPattern = /^(?:yes|yeah|yep|confirm(?:ed)?|ok(?:ay)?|haan|han|ha|हाँ|हां|जी|ஆம்|ஆமாம்|சரி|correct|sure|sahi|ठीक है)(?:[,.!।\s]+(?:confirm(?:ed)?|correct|please|yes|thanks|that works|go ahead|sahi hai|theek hai|सही है|ठीक है|சரி|ஆம்))*[.!।\s]*$/i;
export const noPattern = /^(no|nope|nahi|nahin|नहीं|नही|இல்லை|not that|not this)(?:$|[,.!।\s])/i;

type CopyKey =
  | "start_unreachable" | "start_address" | "start_future" | "start_refused" | "start_cod"
  | "confirm_reattempt" | "confirm_address" | "confirm_prepaid" | "confirm_rto"
  | "done_reattempt" | "done_address" | "done_prepaid" | "done_rto" | "done_optout"
  | "need_schedule" | "need_address" | "bad_pincode" | "not_serviceable"
  | "redirect" | "no_promise" | "abuse" | "correction" | "human" | "reminder" | "handoff" | "write_failed";

const copy: Record<Language, Record<CopyKey, string>> = {
  en: {
    start_unreachable: "Hi {name}, I’m the delivery assistant for {brand}. We couldn’t reach you for AWB {awb}. Would you like another attempt? Tell me tomorrow/day after and morning, afternoon, or evening.",
    start_address: "Hi {name}, I’m the delivery assistant for {brand}. The courier reported an address issue for AWB {awb}. Please send the full address, a nearby landmark, and 6-digit pincode.",
    start_future: "Hi {name}, I’m the delivery assistant for {brand}. Let’s choose a new slot for AWB {awb}. Tell me tomorrow/day after and morning, afternoon, or evening.",
    start_refused: "Hi {name}, I’m the delivery assistant for {brand}. The courier marked AWB {awb} as refused. Would you like another delivery attempt, or should I confirm return to sender?",
    start_cod: "Hi {name}, I’m the delivery assistant for {brand}. The courier reported cash wasn’t ready for AWB {awb}. I can arrange another slot or switch it to prepaid. Which works for you?",
    confirm_reattempt: "Please confirm: re-attempt on {date} in the {slot}. Reply Yes to confirm or No to change it.",
    confirm_address: "Please confirm this update: {line1}; landmark: {landmark}; pincode: {pincode}. Reply Yes or No.",
    confirm_prepaid: "Please confirm switching this order from COD to prepaid. The TMS will send the official payment link. Reply Yes or No.",
    confirm_rto: "Please confirm: return this shipment to the sender. Reply Yes or No.",
    done_reattempt: "Confirmed — delivery is scheduled for {date} in the {slot}. Thank you.",
    done_address: "Confirmed — the address has been updated for the next delivery attempt. Thank you.",
    done_prepaid: "Prepaid requested. Please complete payment using the official link sent by the delivery system.",
    done_rto: "Confirmed — the shipment will be returned to the sender. Thank you.",
    done_optout: "You’re opted out. We won’t send more messages here.",
    need_schedule: "Which day and slot work for you? Choose today through three days ahead, excluding Sunday, and morning, afternoon or evening.",
    need_address: "I need the full address, a nearby landmark, and a valid 6-digit pincode.",
    bad_pincode: "That pincode must contain exactly 6 digits. Please send the correct pincode.",
    not_serviceable: "That pincode is not serviceable. Please send a different nearby serviceable address and pincode, or I can hand this to our ops team.",
    redirect: "I can only help with this delivery. Would you like a new slot, an address correction, prepaid, or return to sender?",
    no_promise: "I can’t offer or promise a discount or refund. I can arrange another delivery attempt or return the shipment. Which do you prefer?",
    abuse: "I’m sorry this has been frustrating. I’ll close this chat without making any change. The ops team can take over if you need more help.",
    correction: "No problem — tell me what you would like to change.",
    human: "An ops specialist has taken over this conversation.",
    reminder: "A quick reminder about your {brand} delivery: reply here if you’d like help with the failed attempt. This is the only reminder we’ll send.",
    handoff: "We didn’t hear back, so I’ve handed this to the ops team. No more automated reminders will be sent.",
    write_failed: "I couldn’t safely confirm the change with the delivery system. I’ve handed this to the ops team; no change has been promised.",
  },
  hinglish: {
    start_unreachable: "Namaste {name}, main {brand} delivery assistant hoon. AWB {awb} ke liye aapse contact nahi ho paaya. Dobara delivery chahiye? Kal/parso aur subah, dopahar ya shaam batayein.",
    start_address: "Namaste {name}, AWB {awb} mein address issue hai. Poora address, paas ka landmark aur 6-digit pincode bhej dein.",
    start_future: "Namaste {name}, AWB {awb} ka naya delivery slot choose karte hain. Kal/parso aur subah, dopahar ya shaam batayein.",
    start_refused: "Namaste {name}, AWB {awb} refused mark hua hai. Dobara delivery karayein ya sender ko return confirm karein?",
    start_cod: "Namaste {name}, AWB {awb} ke liye cash ready nahi tha. Naya slot ya prepaid switch kar sakte hain. Kya theek rahega?",
    confirm_reattempt: "Confirm karein: {date}, {slot} mein dobara delivery. Yes/Haan ya No reply karein.",
    confirm_address: "Confirm karein: {line1}; landmark: {landmark}; pincode: {pincode}. Haan ya Nahi reply karein.",
    confirm_prepaid: "COD se prepaid switch confirm karein. Official payment link TMS bhejega. Haan ya Nahi?",
    confirm_rto: "Shipment sender ko return karna confirm karein. Haan ya Nahi?",
    done_reattempt: "Confirm ho gaya — delivery {date}, {slot} mein hogi. Dhanyavaad.",
    done_address: "Confirm ho gaya — next attempt ke liye address update kar diya hai. Dhanyavaad.",
    done_prepaid: "Prepaid request ho gayi hai. Sirf delivery system ke official link se payment karein.",
    done_rto: "Confirm ho gaya — shipment sender ko return hoga. Dhanyavaad.",
    done_optout: "Aap opt out ho gaye hain. Yahan aur message nahi bhejenge.",
    need_schedule: "Kal ya parso aur subah, dopahar ya shaam ka slot batayein.",
    need_address: "Poora address, paas ka landmark aur valid 6-digit pincode chahiye.",
    bad_pincode: "Pincode exactly 6 digits ka hona chahiye. Sahi pincode bhejein.",
    not_serviceable: "Yeh pincode serviceable nahi hai. Koi paas ka serviceable address/pincode bhejein, ya ops team help karegi.",
    redirect: "Main sirf is delivery mein help kar sakta hoon. Naya slot, address correction, prepaid ya return — kya chahiye?",
    no_promise: "Main discount ya refund promise nahi kar sakta. Dobara delivery ya return arrange kar sakta hoon. Kya prefer karenge?",
    abuse: "Pareshani ke liye maaf kijiye. Main bina change kiye chat close kar raha hoon. Zarurat par ops team help karegi.",
    correction: "Koi baat nahi — kya change karna hai batayein.",
    human: "Ops specialist ne yeh conversation take over kar li hai.",
    reminder: "Aapki {brand} delivery ka reminder: failed attempt mein help ke liye reply karein. Yeh hamara ek hi reminder hai.",
    handoff: "Reply nahi mila, isliye ops team ko hand off kar diya hai. Aur automated reminder nahi aayega.",
    write_failed: "Delivery system mein change safely confirm nahi hua. Ops team ko hand off kiya hai; koi change promise nahi hua.",
  },
  hi: {
    start_unreachable: "नमस्ते {name}, मैं {brand} का डिलीवरी सहायक हूँ। AWB {awb} के लिए आपसे संपर्क नहीं हो पाया। दोबारा डिलीवरी के लिए कल/परसों और सुबह, दोपहर या शाम बताइए।",
    start_address: "नमस्ते {name}, AWB {awb} में पते की समस्या है। पूरा पता, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजिए।",
    start_future: "नमस्ते {name}, AWB {awb} के लिए नया समय चुनें। कल/परसों और सुबह, दोपहर या शाम बताइए।",
    start_refused: "नमस्ते {name}, AWB {awb} को लेने से मना किया गया है। दोबारा डिलीवरी चाहिए या प्रेषक को वापस भेजें?",
    start_cod: "नमस्ते {name}, AWB {awb} के लिए नकद तैयार नहीं था। नया समय या प्रीपेड चुन सकते हैं। क्या ठीक रहेगा?",
    confirm_reattempt: "पुष्टि करें: {date} को {slot} में दोबारा डिलीवरी। हाँ या नहीं लिखें।",
    confirm_address: "पुष्टि करें: {line1}; लैंडमार्क: {landmark}; पिनकोड: {pincode}। हाँ या नहीं लिखें।",
    confirm_prepaid: "COD से प्रीपेड करना है। आधिकारिक पेमेंट लिंक TMS भेजेगा। हाँ या नहीं?",
    confirm_rto: "सामान प्रेषक को वापस भेजने की पुष्टि करें। हाँ या नहीं?",
    done_reattempt: "पुष्टि हो गई — डिलीवरी {date} को {slot} में होगी। धन्यवाद।",
    done_address: "पुष्टि हो गई — अगली डिलीवरी के लिए पता अपडेट हो गया है। धन्यवाद।",
    done_prepaid: "प्रीपेड का अनुरोध दर्ज हुआ। केवल आधिकारिक लिंक से भुगतान करें।",
    done_rto: "पुष्टि हो गई — सामान प्रेषक को वापस जाएगा। धन्यवाद।",
    done_optout: "आपने संदेश बंद कर दिए हैं। अब और संदेश नहीं भेजे जाएंगे।",
    need_schedule: "कल या परसों और सुबह, दोपहर या शाम का समय बताइए।",
    need_address: "पूरा पता, पास का लैंडमार्क और सही 6 अंकों का पिनकोड चाहिए।",
    bad_pincode: "पिनकोड ठीक 6 अंकों का होना चाहिए। सही पिनकोड भेजिए।",
    not_serviceable: "यह पिनकोड सेवा क्षेत्र में नहीं है। पास का दूसरा पता/पिनकोड भेजिए या ऑप्स टीम मदद करेगी।",
    redirect: "मैं केवल इस डिलीवरी में मदद कर सकता हूँ। नया समय, पता सुधार, प्रीपेड या वापसी — क्या चाहिए?",
    no_promise: "मैं छूट या रिफंड का वादा नहीं कर सकता। दोबारा डिलीवरी या वापसी करा सकता हूँ। क्या चुनेंगे?",
    abuse: "असुविधा के लिए खेद है। बिना कोई बदलाव किए यह चैट बंद कर रहा हूँ। ज़रूरत पर ऑप्स टीम मदद करेगी।",
    correction: "कोई बात नहीं — क्या बदलना है बताइए।",
    human: "ऑप्स विशेषज्ञ ने यह बातचीत संभाल ली है।",
    reminder: "आपकी {brand} डिलीवरी का स्मरण: मदद के लिए यहाँ जवाब दें। यह हमारा एकमात्र स्मरण है।",
    handoff: "जवाब नहीं मिला, इसलिए ऑप्स टीम को सौंप दिया है। अब स्वचालित संदेश नहीं आएगा।",
    write_failed: "डिलीवरी सिस्टम में बदलाव की सुरक्षित पुष्टि नहीं हुई। ऑप्स टीम को सौंप दिया है; कोई बदलाव तय नहीं है।",
  },
  ta: {
    start_unreachable: "வணக்கம் {name}, நான் {brand} டெலிவரி உதவியாளர். AWB {awb} க்காக உங்களை தொடர்பு கொள்ள முடியவில்லை. நாளை/நாளை மறுநாள், காலை/மதியம்/மாலை மீண்டும் டெலிவரி செய்யலாமா?",
    start_address: "வணக்கம் {name}, AWB {awb} முகவரியில் சிக்கல் உள்ளது. முழு முகவரி, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு அனுப்புங்கள்.",
    start_future: "வணக்கம் {name}, AWB {awb} க்கு புதிய நேரத்தை தேர்வு செய்வோம். நாளை/நாளை மறுநாள், காலை/மதியம்/மாலை சொல்லுங்கள்.",
    start_refused: "வணக்கம் {name}, AWB {awb} மறுக்கப்பட்டதாக உள்ளது. மீண்டும் டெலிவரி வேண்டுமா அல்லது அனுப்புநருக்கு திருப்பலாமா?",
    start_cod: "வணக்கம் {name}, AWB {awb} க்கு பணம் தயாராக இல்லை. புதிய நேரம் அல்லது prepaid தேர்வு செய்யலாம். எது வேண்டும்?",
    confirm_reattempt: "உறுதி செய்யுங்கள்: {date}, {slot} மீண்டும் டெலிவரி. ஆம் அல்லது இல்லை என்று பதிலளிக்கவும்.",
    confirm_address: "உறுதி செய்யுங்கள்: {line1}; அடையாளம்: {landmark}; பின்கோடு: {pincode}. ஆம் அல்லது இல்லை?",
    confirm_prepaid: "COD இலிருந்து prepaid மாற்றத்தை உறுதி செய்யுங்கள். அதிகாரப்பூர்வ payment link ஐ TMS அனுப்பும். ஆம் அல்லது இல்லை?",
    confirm_rto: "பொருளை அனுப்புநருக்கு திருப்புவதை உறுதி செய்யுங்கள். ஆம் அல்லது இல்லை?",
    done_reattempt: "உறுதி செய்யப்பட்டது — {date}, {slot} டெலிவரி செய்யப்படும். நன்றி.",
    done_address: "உறுதி செய்யப்பட்டது — அடுத்த டெலிவரிக்காக முகவரி புதுப்பிக்கப்பட்டது. நன்றி.",
    done_prepaid: "முன்பணம் செலுத்தும் கோரிக்கை பதிவு செய்யப்பட்டது. அதிகாரப்பூர்வ இணைப்பில் மட்டும் பணம் செலுத்துங்கள்.",
    done_rto: "உறுதி செய்யப்பட்டது — பொருள் அனுப்புநருக்கு திருப்பப்படும். நன்றி.",
    done_optout: "நீங்கள் விலகிவிட்டீர்கள். இனி இங்கு செய்திகள் அனுப்பப்படாது.",
    need_schedule: "நாளை அல்லது நாளை மறுநாள்; காலை, மதியம் அல்லது மாலை நேரத்தை சொல்லுங்கள்.",
    need_address: "முழு முகவரி, அருகிலுள்ள அடையாளம், சரியான 6 இலக்க பின்கோடு தேவை.",
    bad_pincode: "பின்கோடு சரியாக 6 இலக்கங்கள் இருக்க வேண்டும். சரியான பின்கோடை அனுப்புங்கள்.",
    not_serviceable: "இந்த பின்கோடுக்கு சேவை இல்லை. அருகிலுள்ள வேறு முகவரி/பின்கோடு அனுப்புங்கள் அல்லது ops குழு உதவும்.",
    redirect: "இந்த டெலிவரிக்கு மட்டும் உதவ முடியும். புதிய நேரம், முகவரி திருத்தம், prepaid அல்லது return — எது வேண்டும்?",
    no_promise: "தள்ளுபடி அல்லது refund உறுதி செய்ய முடியாது. மீண்டும் டெலிவரி அல்லது return ஏற்பாடு செய்யலாம். எதை தேர்வு செய்கிறீர்கள்?",
    abuse: "சிரமத்திற்கு மன்னிக்கவும். எந்த மாற்றமும் செய்யாமல் chat ஐ முடிக்கிறேன். தேவைப்பட்டால் ops குழு உதவும்.",
    correction: "பரவாயில்லை — எதை மாற்ற வேண்டும் என்று சொல்லுங்கள்.",
    human: "Ops நிபுணர் இந்த உரையாடலை ஏற்றுக்கொண்டார்.",
    reminder: "உங்கள் {brand} டெலிவரி நினைவூட்டல்: உதவி வேண்டுமெனில் பதிலளிக்கவும். இது ஒரே நினைவூட்டல்.",
    handoff: "பதில் வராததால் ops குழுவிடம் ஒப்படைத்தோம். இனி தானியங்கி நினைவூட்டல் வராது.",
    write_failed: "டெலிவரி அமைப்பில் மாற்றம் பாதுகாப்பாக உறுதி செய்யப்படவில்லை. Ops குழுவிடம் ஒப்படைக்கப்பட்டது.",
  },
};

export function t(lang: Language, key: CopyKey, values: Record<string, string> = {}) {
  return Object.entries(values).reduce((value, [name, replacement]) => value.replaceAll(`{${name}}`, replacement), copy[lang][key]);
}
