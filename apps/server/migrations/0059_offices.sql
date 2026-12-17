-- The holding company's second office is the chairperson of the Executive Committee (the former
-- Board of Executives). That person is nominated and is not necessarily the CEO. The office keeps
-- its kind ("ceo") so approvals that name it keep working; only its title changes.
UPDATE offices SET title = 'Executive Committee Chairperson' WHERE kind = 'ceo' AND title = 'Chairperson / CEO';
