-- Vereinsinventar unter /inventar. Einmalige Einrichtung auf MySQL 8.0.16+.
-- Ausführen, nachdem das bestehende Schema mit users und role_permissions vorhanden ist.
--   mysql -u <user> -p <database> < docs/sql/2026-12-10-inventar.sql
-- MySQL committet bei DDL implizit. Vorhandene Tabellen bleiben bei einem Abbruch erhalten.

CREATE TABLE IF NOT EXISTS `inventory_locations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`notes` text,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `inventory_locations_id` PRIMARY KEY (`id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_categories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `inventory_categories_id` PRIMARY KEY (`id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`notes` text,
	`condition` enum('ready','needs_attention','damaged'),
	`photoUrl` text,
	`photoKey` text,
	`revision` int NOT NULL DEFAULT 1,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `inventory_items_id` PRIMARY KEY (`id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_item_categories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`categoryId` int NOT NULL,
	CONSTRAINT `inventory_item_categories_id` PRIMARY KEY (`id`),
	UNIQUE KEY `inventory_items_category_unique` (`itemId`, `categoryId`),
	KEY `idx_inventory_item_categories_category` (`categoryId`),
	CONSTRAINT `inventory_item_categories_itemId_inventory_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `inventory_items` (`id`),
	CONSTRAINT `inventory_item_categories_categoryId_inventory_categories_id_fk` FOREIGN KEY (`categoryId`) REFERENCES `inventory_categories` (`id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_stocks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`locationId` int NOT NULL,
	`quantity` int NOT NULL,
	CONSTRAINT `inventory_stocks_id` PRIMARY KEY (`id`),
	UNIQUE KEY `inventory_stock_item_location_unique` (`itemId`, `locationId`),
	KEY `idx_inventory_stocks_location` (`locationId`),
	CONSTRAINT `inventory_stocks_itemId_inventory_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `inventory_items` (`id`),
	CONSTRAINT `inventory_stocks_locationId_inventory_locations_id_fk` FOREIGN KEY (`locationId`) REFERENCES `inventory_locations` (`id`),
	CONSTRAINT `inventory_stock_quantity_check` CHECK (`quantity` > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_loans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`locationId` int NOT NULL,
	`borrowerId` int,
	`borrowerName` varchar(255) NOT NULL,
	`requestId` varchar(36) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`returnedAt` timestamp NULL,
	`returnedBy` int,
	CONSTRAINT `inventory_loans_id` PRIMARY KEY (`id`),
	UNIQUE KEY `inventory_loans_request_unique` (`requestId`),
	KEY `idx_inventory_loans_location_returned` (`locationId`, `returnedAt`),
	KEY `idx_inventory_loans_returned` (`returnedAt`),
	CONSTRAINT `inventory_loans_locationId_inventory_locations_id_fk` FOREIGN KEY (`locationId`) REFERENCES `inventory_locations` (`id`),
	CONSTRAINT `inventory_loans_borrowerId_users_id_fk` FOREIGN KEY (`borrowerId`) REFERENCES `users` (`id`) ON DELETE SET NULL,
	CONSTRAINT `inventory_loans_returnedBy_users_id_fk` FOREIGN KEY (`returnedBy`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `inventory_loan_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`loanId` int NOT NULL,
	`itemId` int NOT NULL,
	`quantity` int NOT NULL,
	CONSTRAINT `inventory_loan_items_id` PRIMARY KEY (`id`),
	UNIQUE KEY `inventory_loan_items_loan_item_unique` (`loanId`, `itemId`),
	KEY `idx_inventory_loan_items_item` (`itemId`),
	CONSTRAINT `inventory_loan_items_loanId_inventory_loans_id_fk` FOREIGN KEY (`loanId`) REFERENCES `inventory_loans` (`id`),
	CONSTRAINT `inventory_loan_items_itemId_inventory_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `inventory_items` (`id`),
	CONSTRAINT `inventory_loan_items_quantity_check` CHECK (`quantity` > 0)
) ENGINE=InnoDB;

-- Standardzugriff beim Rollout. Dieser Abschnitt kann entzogene Rechte wieder
-- vergeben und gehört nur zur erstmaligen Einrichtung des Inventars.
INSERT IGNORE INTO `role_permissions` (`permissionKey`, `role`) VALUES
	('manage_inventory', 'admin'),
	('manage_inventory', 'maintainer');
