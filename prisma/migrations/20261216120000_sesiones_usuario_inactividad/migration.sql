-- CreateTable
CREATE TABLE `Sesion_Usuario` (
    `ID_Sesion` VARCHAR(255) NOT NULL,
    `ID_User` VARCHAR(255) NOT NULL,
    `Creada_En` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `Ultima_Actividad` DATETIME(3) NOT NULL,
    `Expira_En` DATETIME(3) NOT NULL,
    `Revocada_En` DATETIME(3) NULL,

    INDEX `Sesion_Usuario_ID_User_idx`(`ID_User`),
    INDEX `Sesion_Usuario_Ultima_Actividad_idx`(`Ultima_Actividad`),
    INDEX `Sesion_Usuario_Expira_En_idx`(`Expira_En`),
    INDEX `Sesion_Usuario_Revocada_En_idx`(`Revocada_En`),
    PRIMARY KEY (`ID_Sesion`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Sesion_Usuario` ADD CONSTRAINT `Sesion_Usuario_ID_User_fkey` FOREIGN KEY (`ID_User`) REFERENCES `Usuario`(`ID_User`) ON DELETE CASCADE ON UPDATE CASCADE;
