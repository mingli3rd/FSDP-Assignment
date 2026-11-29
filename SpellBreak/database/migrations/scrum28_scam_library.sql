-- SCRUM-28: Known AI-scam library.
-- Each scam type has a plain-words name, a one-line explanation, and its usual tricks.
-- The analysis service (backend/services/scamLibrary.js) matches every check to the closest type.
--
-- Run once on every database, new or old. It is safe to run again: it creates the table if it
-- is missing, then adds or updates the library rows (it never deletes anything).
--
-- code         must match SCAM_TYPES in backend/services/ai/scamSchema.js, so the AI's pick is a simple lookup
-- channels     where this scam usually arrives: message, image, voice_call, voice_note, video_call
-- who_words    words that point to this type (who they claim to be, what they talk about)
-- usual_tricks JSON: [{ "name": "...", "words": ["...", ...] }]. A trick counts as found when one of its
--              words appears in the check's tricks, claimed identity, request or the masked text.

IF OBJECT_ID('dbo.ScamTypes', 'U') IS NULL
BEGIN
    CREATE TABLE ScamTypes (
        code          VARCHAR(40)   NOT NULL PRIMARY KEY,
        name          NVARCHAR(100) NOT NULL,
        explanation   NVARCHAR(400) NOT NULL,
        channels      VARCHAR(100)  NOT NULL,
        who_words     NVARCHAR(MAX) NOT NULL,   -- JSON array of strings
        usual_tricks  NVARCHAR(MAX) NOT NULL,   -- JSON array of { name, words }
        sort_order    INT           NOT NULL DEFAULT 0,
        updated_at    DATETIME2     NOT NULL DEFAULT SYSDATETIME()
    );
END
GO

MERGE ScamTypes AS target
USING (VALUES
('voice_clone_family', N'Cloned voice of a family member',
 N'A scammer copies a family member''s voice with AI from a few seconds of online video, then calls or sends a voice note saying they are in trouble and need money fast.',
 'voice_call,voice_note,video_call,message',
 N'["son","daughter","mum","mom","ma","dad","papa","grandson","granddaughter","grandma","grandpa","brother","sister","family","auntie","uncle","it''s me","it is me"]',
 N'[{"name":"Urgency","words":["urgency","urgent","right now","immediately","asap","hurry","emergency"]},
    {"name":"A story about being in trouble","words":["accident","hospital","arrested","police station","in trouble","stuck","lost my phone"]},
    {"name":"Asks you to keep it secret","words":["secrecy","don''t tell","do not tell","keep this","between us","secret"]},
    {"name":"Calling from a new number","words":["new number","lost my phone","changed my number","my new phone"]},
    {"name":"Money to someone else''s account","words":["money request","friend''s account","another account","transfer to","paynow"]}]',
 1),
('voice_clone_bank', N'AI voice pretending to be bank staff',
 N'An AI voice says it is from your bank, warns of a problem with your account, and asks for your login details, a code, or a transfer to a "safe" account.',
 'voice_call,voice_note,message',
 N'["ocbc","bank","dbs","uob","posb","fraud team","fraud department","customer service","bank officer"]',
 N'[{"name":"A fake alarm about your account","words":["threat","suspicious transaction","suspended","blocked","compromised","unusual activity","locked","frozen"]},
    {"name":"Asks for codes","words":["asks for codes","otp","one-time","verification code","pin","password"]},
    {"name":"Move money to a \"safe\" account","words":["safe account","protect your money","move your money","secure account"]},
    {"name":"Urgency","words":["urgency","urgent","right now","immediately","within 24 hours","today"]}]',
 2),
('deepfake_executive', N'Deepfake boss or manager',
 N'A video call or message with a face and voice copied from your boss asks you to make an urgent, confidential payment to a new supplier.',
 'video_call,voice_call,voice_note,message',
 N'["boss","ceo","cfo","director","manager","company","vendor","supplier","invoice","colleague","finance team"]',
 N'[{"name":"Urgency","words":["urgency","urgent","right now","immediately","today","before the end of the day"]},
    {"name":"Asks you to keep it secret","words":["secrecy","confidential","don''t tell","do not tell","between us"]},
    {"name":"Pay a new account","words":["money request","new vendor","new supplier","new account","changed bank details","pay a vendor"]},
    {"name":"Uses their authority","words":["impersonation","in a meeting","can''t talk","just do it","explain later","pay you back"]}]',
 3),
('deepfake_government', N'Deepfake police or government officer',
 N'A video call from someone who looks like a police, MAS or ICA officer says you are linked to a crime and must move money or share details to clear your name.',
 'video_call,voice_call,message',
 N'["police","spf","mas","ica","government","officer","inspector","court","warrant","investigation","interpol","customs","ministry"]',
 N'[{"name":"Threatens arrest or trouble","words":["threat","arrest","warrant","jail","charged","money laundering","crime","case against you"]},
    {"name":"Asks you to keep it secret","words":["secrecy","confidential","don''t tell","do not tell","gag order"]},
    {"name":"Move money to be checked","words":["money request","safe account","verify your funds","transfer your money","assets"]},
    {"name":"Shows fake ID or papers","words":["warrant card","badge","official letter","case number","id card"]}]',
 4),
('deepfake_investment', N'Deepfake investment pitch',
 N'An ad or video uses an AI copy of a famous person to promote an investment that promises big, guaranteed returns.',
 'video_call,message,image',
 N'["invest","investment","returns","profit","crypto","bitcoin","trading","platform","prime minister","minister","celebrity","expert"]',
 N'[{"name":"A famous face recommends it","words":["endorsed","as seen","minister","celebrity","recommended by","prime minister"]},
    {"name":"Guaranteed big returns","words":["too good to be true","guaranteed","risk-free","double your","returns","profit"]},
    {"name":"Only for a short time","words":["urgency","limited","only today","last chance","slots left"]},
    {"name":"Start with a small amount","words":["start with","small amount","deposit","minimum","only $"]}]',
 5),
('ai_phishing_message', N'AI-written scam message',
 N'A well-written SMS, email or chat pretends to be a bank, delivery firm or company and pushes you to click a link or log in.',
 'message,image',
 N'["click","link","verify","log in","login","account","parcel","delivery","singpost","refund","reward"]',
 N'[{"name":"A link to click","words":["fake link","http","www.","click","tap the link","bit.ly"]},
    {"name":"A fake alarm about your account","words":["threat","suspended","blocked","locked","unusual activity","expired"]},
    {"name":"Asks for your details","words":["asks for bank details","asks for codes","password","card number","otp","nric","personal details"]},
    {"name":"Urgency","words":["urgency","urgent","immediately","within 24 hours","today","now"]}]',
 6),
('ai_generated_image', N'AI-made picture',
 N'A fake screenshot, receipt, ID, ticket or product photo is made with AI to make a story look real.',
 'image,message',
 N'["screenshot","receipt","photo","picture","id","ticket","proof","transfer slip"]',
 N'[{"name":"Fake proof","words":["receipt","proof","screenshot","payment slip","transfer slip"]},
    {"name":"Signs the picture was made by AI","words":["ai-generated","ai-made","ai generated","edited","fake photo","too perfect"]},
    {"name":"Pay first","words":["pay first","deposit","upfront"]}]',
 7),
('ecommerce_scam', N'Online shopping scam',
 N'A seller on Carousell, Facebook or Telegram offers a great deal, asks you to pay first, then disappears.',
 'message,image',
 N'["carousell","seller","buyer","deal","item","ticket","concert","marketplace","shop","order"]',
 N'[{"name":"Pay first","words":["pay first","deposit","upfront","transfer first","paynow first"]},
    {"name":"A deal that is too good","words":["too good to be true","cheap","discount","below market","best price"]},
    {"name":"Moves you off the app","words":["whatsapp me","telegram","outside carousell","direct transfer","contact me at"]},
    {"name":"Urgency","words":["urgency","many buyers","last one","today only","hurry"]}]',
 8),
('job_scam', N'Job scam',
 N'A "recruiter" offers easy money for simple online tasks, pays small amounts at first, then asks you to top up to unlock bigger earnings.',
 'message,voice_call',
 N'["job","hiring","recruiter","part-time","work from home","task","tasks","commission","salary"]',
 N'[{"name":"Easy money","words":["too good to be true","easy money","per day","commission","simple tasks","earn"]},
    {"name":"Asks you to top up","words":["top up","top-up","deposit","unlock","recharge"]},
    {"name":"Small payouts first","words":["bonus","you earned","paid you","first payment"]},
    {"name":"Moves you off the app","words":["whatsapp","telegram","contact me at"]}]',
 9),
('fake_friend_code', N'Fake friend asking for a code',
 N'Someone using a friend''s hacked account, or an AI copy of their voice, asks you to send a code you just received. The code lets them take over your account.',
 'message,voice_call,voice_note',
 N'["friend","bro","sis","buddy","whatsapp","telegram","sent you a code","wrong number"]',
 N'[{"name":"Asks for a code","words":["asks for codes","code","otp","6-digit","verification code"]},
    {"name":"Says it was sent by mistake","words":["by mistake","wrong number","accidentally","sent to you instead"]},
    {"name":"Urgency","words":["urgency","urgent","quickly","right now","asap"]}]',
 10)
) AS source (code, name, explanation, channels, who_words, usual_tricks, sort_order)
ON target.code = source.code
WHEN MATCHED THEN UPDATE SET
    name = source.name, explanation = source.explanation, channels = source.channels,
    who_words = source.who_words, usual_tricks = source.usual_tricks, sort_order = source.sort_order,
    updated_at = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT (code, name, explanation, channels, who_words, usual_tricks, sort_order)
    VALUES (source.code, source.name, source.explanation, source.channels, source.who_words, source.usual_tricks, source.sort_order);
GO

SELECT code, name FROM ScamTypes ORDER BY sort_order;
