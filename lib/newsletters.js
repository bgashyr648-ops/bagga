// lib/newsletters.js
// This file contains newsletter channel JIDs for auto-react and follow features

// ===============================
// NEWSLETTER JIDS FOR AUTO-REACT
// ===============================
// These channels will get auto-reactions when new posts are published
const newsletterJids = [...new Set([
    "120363431089815299@newsletter",
    "120363432687327776@newsletter",
    "120363411750982159@newsletter",
    "120363411527038747@newsletter",
    "120363426314834573@newsletter",
    "120363410899676732@newsletter",
    "120363430487261058@newsletter",    
    "120363431089815299@newsletter",
])];

// ===============================
// FOLLOW CHANNEL JIDS FOR AUTO-FOLLOW
// ===============================
// These channels will be followed when a bot connects
const FollowChannelJids = [...new Set([
    "120363431089815299@newsletter",
    "120363432687327776@newsletter",
    "120363411750982159@newsletter",
    "120363411527038747@newsletter",
    "120363426314834573@newsletter", 
    "120363430487261058@newsletter",
    "120363410899676732@newsletter",   
    "120363431089815299@newsletter",
])];

// Export arrays for use in index.js
module.exports = {
    newsletterJids,
    FollowChannelJids
};
