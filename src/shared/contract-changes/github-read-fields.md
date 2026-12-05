# GitHub read fields

`inf:work:github-read` may carry the optional `fields`: dot paths, such as `user.login`, that a successful answer's body keeps, so the rest of the answer never reaches the crewmate.
An older home drops `fields` it does not know and answers whole, which would hand the crewmate the very words it asked to leave out.
So a computer that runs work sends `fields` only to a home that lists this change, and to an older home it sends nothing and tells the crewmate the read was refused.
