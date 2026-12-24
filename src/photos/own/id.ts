/** Whether an id is of an own photo. The server gives all of them this start, and Lander's have none. */
export const isOwnId = (id: string): boolean => id.startsWith('own-')
