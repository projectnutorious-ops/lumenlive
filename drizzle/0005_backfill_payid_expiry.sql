UPDATE `payidPurchases`
SET `expiresAt` = DATE_ADD(`createdAt`, INTERVAL 24 HOUR)
WHERE `expiresAt` IS NULL
   OR CAST(`expiresAt` AS CHAR) = '0000-00-00 00:00:00';
