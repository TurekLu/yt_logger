
print("\n=== 1. Kontekst wyborów (zdarzenie + ekspozycja + metadane + sesja) ===");
printjson(
  db.events
    .aggregate([
      { $match: { eventType: "click" } },
      { $lookup: { from: "impressions", localField: "impressionId", foreignField: "impressionId", as: "ekspozycja" } },
      { $lookup: { from: "sessions", localField: "sessionId", foreignField: "sessionId", as: "sesja" } },
      {
        $lookup: {
          from: "contents",
          let: { c: "$contentId", p: "$participantId" },
          pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$contentId", "$$c"] }, { $eq: ["$participantId", "$$p"] }] } } }],
          as: "metadane"
        }
      },
      { $unwind: { path: "$ekspozycja", preserveNullAndEmptyArrays: true } },
      { $unwind: { path: "$sesja", preserveNullAndEmptyArrays: true } },
      { $unwind: { path: "$metadane", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          czas: { $toDate: "$timestamp" },
          tryb: "$sesja.mode",
          wybrany: "$metadane.title",
          kategoria: "$metadane.category",
          powierzchnia: "$ekspozycja.surface",
          pozycja: "$ekspozycja.position",
          pochodzenie: "$ekspozycja.origin",
          sekundyOdEkspozycji: { $divide: [{ $subtract: ["$timestamp", "$ekspozycja.timestamp"] }, 1000] }
        }
      },
      { $sort: { czas: 1 } }
    ])
    .toArray()
);


print("\n=== 2. Alternatywy widoczne obok wybranego kafelka ===");
printjson(
  db.events
    .aggregate([
      { $match: { eventType: "click", impressionId: { $ne: null } } },
      { $lookup: { from: "impressions", localField: "impressionId", foreignField: "impressionId", as: "w" } },
      { $unwind: "$w" },
      {
        $lookup: {
          from: "impressions",
          let: { s: "$sessionId", pow: "$w.surface", od: { $subtract: ["$w.timestamp", 60000] }, do: "$timestamp" },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ["$sessionId", "$$s"] }, { $eq: ["$surface", "$$pow"] }, { $gte: ["$timestamp", "$$od"] }, { $lte: ["$timestamp", "$$do"] }] } } },
            { $project: { _id: 0, contentId: 1, position: 1, origin: 1 } },
            { $sort: { position: 1 } }
          ],
          as: "widoczne"
        }
      },
      { $project: { _id: 0, wybrany: "$w.contentId", pozycja: "$w.position", powierzchnia: "$w.surface", widoczne: 1 } }
    ])
    .toArray()
);


print("\n=== 3. Treści wprowadzone: decyzja, ekspozycja, wybór ===");
printjson(
  db.injections
    .aggregate([
      { $lookup: { from: "impressions", localField: "injectionId", foreignField: "injectionId", as: "ekspozycja" } },
      { $unwind: { path: "$ekspozycja", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "events",
          let: { i: "$ekspozycja.impressionId" },
          pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$impressionId", "$$i"] }, { $eq: ["$eventType", "click"] }] } } }],
          as: "wybor"
        }
      },
      {
        $project: {
          _id: 0,
          czasDecyzji: { $toDate: "$timestamp" },
          tresc: "$contentId",
          status: 1,
          przyczyna: "$reason",
          pozycjaZamierzona: "$targetPosition",
          pozycjaRzeczywista: "$ekspozycja.position",
          zobaczona: { $cond: [{ $ifNull: ["$ekspozycja", false] }, true, false] },
          wybrana: { $gt: [{ $size: "$wybor" }, 0] }
        }
      }
    ])
    .toArray()
);


print("\n=== 4. Pokrycie metadanymi treści, które były widoczne ===");
printjson(
  db.impressions
    .aggregate([
      { $match: { contentKind: "video" } },
      { $group: { _id: { participantId: "$participantId", contentId: "$contentId" }, ekspozycje: { $sum: 1 } } },
      {
        $lookup: {
          from: "contents",
          let: { c: "$_id.contentId", p: "$_id.participantId" },
          pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$contentId", "$$c"] }, { $eq: ["$participantId", "$$p"] }] } } }],
          as: "metadane"
        }
      },
      {
        $group: {
          _id: null,
          trescilacznie: { $sum: 1 },
          zMetadanymi: { $sum: { $cond: [{ $gt: [{ $size: "$metadane" }, 0] }, 1, 0] } },
          zKategoria: { $sum: { $cond: [{ $ifNull: [{ $arrayElemAt: ["$metadane.category", 0] }, false] }, 1, 0] } }
        }
      },
      { $project: { _id: 0, trescilacznie: 1, zMetadanymi: 1, zKategoria: 1 } }
    ])
    .toArray()
);
