-- Removes the demo data added by scrum25_analytics_demo_seed.sql
-- (every case, audit-trail event and user with an @seed.synthetic.test email).
-- Heemus's sample cases (scrum25_triage_cases_seed.sql) and real accounts are not touched.

USE FSDP;
GO

DELETE e FROM CaseEvents e
JOIN Cases c ON c.id = e.case_id
JOIN Users u ON u.id = c.reporter_id
WHERE u.email LIKE '%@seed.synthetic.test';

DELETE c FROM Cases c
JOIN Users u ON u.id = c.reporter_id
WHERE u.email LIKE '%@seed.synthetic.test';

-- Staff actions by the demo officers on other cases would block the delete, so clear those links first
UPDATE Cases SET assigned_to = NULL
WHERE assigned_to IN (SELECT id FROM Users WHERE email LIKE '%@seed.synthetic.test');
UPDATE CaseEvents SET actor_user_id = NULL
WHERE actor_user_id IN (SELECT id FROM Users WHERE email LIKE '%@seed.synthetic.test');

DELETE FROM Users WHERE email LIKE '%@seed.synthetic.test';
GO
